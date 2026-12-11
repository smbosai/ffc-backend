// Threads, firm notes and the firm's outcome updates in Postgres. TENANT ISOLATION: everything a firm calls goes through
// firmThreads(db, attorneyId), where the id comes from the signed-in user and every referral is re-read under the case
// lock as that firm's, not taken back, and on a lead that is still sent or signed.
import { and, asc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { auditEvents, firmMessages, firmNotes, leads, messageReads, referrals, user } from "../../db/schema";
import { checkUpdate, isFinal, OUTCOME_OF, updateText, type UpdateKind } from "../messaging/update-rules";
import { containsContact } from "../messaging/threads";
import { isLive, type AuditAction, type ReferralOutcome } from "../types";
import { eraseDisputeNotes } from "./disputes";
import type { Db } from "./firm";
import { lockCase } from "./referrals";

export const ERASED_MESSAGE = "[erased on request]";
const record = (tx: Db, leadId: string, actor: string, action: AuditAction, detail: Record<string, string>) => tx.insert(auditEvents).values({ leadId, actor, action, detail });
const post = (tx: Db, referralId: string, from: "ffc" | "firm" | "system", author: string, body: string) => tx.insert(firmMessages).values({ referralId, from, author, body });
const markRead = (db: Db, reader: string, referralId: string) =>
  db.execute(sql`insert into message_reads (reader, referral_id, seq) select ${reader}, ${referralId}, coalesce(max(seq), 0) from firm_messages where referral_id = ${referralId}
    on conflict (reader, referral_id) do update set seq = excluded.seq`);
export const threadOf = (db: Db, referralId: string) => db.select().from(firmMessages).where(eq(firmMessages.referralId, referralId)).orderBy(asc(firmMessages.seq));

/** Unread per referral, in one query. Staff count the firm's messages; a firm member counts everything else. */
export async function unreadCounts(db: Db, reader: string, referralIds: string[], side: "staff" | "firm"): Promise<Map<string, number>> {
  if (!referralIds.length) return new Map();
  const rows = await db.select({ id: firmMessages.referralId, n: sql<number>`count(*)::int` }).from(firmMessages)
    .leftJoin(messageReads, and(eq(messageReads.referralId, firmMessages.referralId), eq(messageReads.reader, reader)))
    .where(and(inArray(firmMessages.referralId, referralIds), side === "staff" ? eq(firmMessages.from, "firm") : ne(firmMessages.from, "firm"), sql`${firmMessages.seq} > coalesce(${messageReads.seq}, 0)`))
    .groupBy(firmMessages.referralId);
  return new Map(rows.map((r) => [r.id, r.n]));
}

/** What a firm still sees: not taken back, on a lead still sent or signed. "Not signed" stays; it was accepted first. */
export const visibleToFirm = (attorneyId: string) =>
  and(eq(referrals.attorneyId, attorneyId), isNull(referrals.revokedAt), or(ne(referrals.outcome, "declined"), isNotNull(referrals.acknowledgedAt)), inArray(leads.status, ["sent_to_attorney", "signed"]));

export type FirmWrite = "ok" | "not_found" | "acknowledge_first";

export function firmThreads(db: Db, attorneyId: string) {
  const find = async (tx: Db, referralId: string) => {
    if (!/^[0-9a-f-]{36}$/i.test(referralId)) return null;
    const [x] = await tx.select({ r: referrals, lead: leads }).from(referrals).innerJoin(leads, eq(leads.id, referrals.leadId)).where(and(eq(referrals.id, referralId), visibleToFirm(attorneyId)));
    return x ?? null;
  };
  /** `act` runs with the case locked and the referral re-read, and only after the firm acknowledged. */
  const write = <T extends string>(referralId: string, act: (tx: Db, x: NonNullable<Awaited<ReturnType<typeof find>>>) => Promise<T>): Promise<T | "not_found" | "acknowledge_first"> =>
    db.transaction(async (t) => {
      const tx = t as unknown as Db;
      const seen = await find(tx, referralId);
      if (!seen || !(await lockCase(tx, seen.r.leadId))) return "not_found" as const;
      const x = await find(tx, referralId);
      if (!x) return "not_found" as const;
      return x.r.acknowledgedAt ? act(tx, x) : ("acknowledge_first" as const);
    });

  return {
    /** Messages and this firm's own notes, marked read. Null if the firm may not open them. */
    async open(referralId: string, memberId: string) {
      const x = await find(db, referralId);
      if (!x?.r.acknowledgedAt) return null;
      const messages = (await threadOf(db, referralId)).map((m) => ({ seq: m.seq, from: m.from, author: m.from === "ffc" ? "FaultFreeClaims" : m.author, body: m.body, at: m.at.toISOString() })); // FFC is one voice
      const notes = (await db.select({ body: firmNotes.body, at: firmNotes.at, by: user.name }).from(firmNotes).leftJoin(user, and(eq(user.id, firmNotes.memberId), eq(user.firmId, attorneyId)))
        .where(eq(firmNotes.referralId, referralId)).orderBy(asc(firmNotes.id))).map((n) => ({ body: n.body, at: n.at.toISOString(), by: n.by ?? "" }));
      await markRead(db, memberId, referralId);
      return { messages, notes };
    },
    message: (referralId: string, memberId: string, name: string, body: string) =>
      write(referralId, async (tx, { r, lead }) => {
        if (containsContact(body, lead)) return "has_contact" as const;
        await post(tx, referralId, "firm", name, body);
        await markRead(tx, memberId, referralId);
        await record(tx, r.leadId, `practice:${memberId}`, "message.sent", { referralId, attorneyId });
        return "ok" as const;
      }),
    note: (referralId: string, memberId: string, body: string) =>
      write(referralId, async (tx, { r }) => {
        await tx.insert(firmNotes).values({ referralId, memberId, body });
        await record(tx, r.leadId, `practice:${memberId}`, "practice.note", { referralId, attorneyId });
        return "ok" as const;
      }),
    /** The firm's structured update, with the same rules as the sample portal. */
    outcome: (referralId: string, memberId: string, name: string, kind: UpdateKind, date: string, reason: string) =>
      write(referralId, async (tx, { r, lead }) => {
        if (isFinal({ outcome: r.outcome as ReferralOutcome })) return "final" as const;
        const bad = checkUpdate(r.sentAt, kind, date, reason);
        if (bad) return bad;
        const actor = `practice:${memberId}`;
        if (kind === "signed" && lead.status === "signed") {
          const [other] = await tx.select({ id: referrals.id }).from(referrals).where(and(eq(referrals.leadId, r.leadId), ne(referrals.id, referralId), eq(referrals.outcome, "signed"))).limit(1);
          if (other) return "already_signed" as const;
        }
        await tx.update(referrals).set({ outcome: OUTCOME_OF[kind], outcomeAt: new Date() }).where(eq(referrals.id, referralId));
        await record(tx, r.leadId, actor, "referral.outcome", { referralId, outcome: OUTCOME_OF[kind] });
        await post(tx, referralId, "firm", name, updateText(kind, date, reason));
        await record(tx, r.leadId, actor, "practice.outcome", { referralId, update: kind, ...(date ? { date } : {}), ...(kind === "not_signed" ? { reason } : {}) });
        if (kind === "signed" && lead.status === "sent_to_attorney") {
          await tx.update(leads).set({ status: "signed", updatedAt: new Date() }).where(eq(leads.id, r.leadId));
          await record(tx, r.leadId, actor, "lead.status_changed", { from: "sent_to_attorney", to: "signed" });
        }
        return "ok" as const;
      }),
  };
}

/** A fixed notice to every firm still holding the lead, once per referral. */
export function postNotice(db: Db, leadId: string, body: string, action: AuditAction, actor: string) {
  return db.transaction(async (t) => {
    const tx = t as unknown as Db;
    if (!(await lockCase(tx, leadId))) return;
    for (const r of await tx.select().from(referrals).where(and(eq(referrals.leadId, leadId), isNull(referrals.revokedAt)))) {
      if (!isLive(r.outcome as ReferralOutcome) || (await tx.select({ seq: firmMessages.seq }).from(firmMessages).where(and(eq(firmMessages.referralId, r.id), eq(firmMessages.body, body))).limit(1)).length) continue;
      await post(tx, r.id, "system", "FaultFreeClaims", body);
      await record(tx, leadId, actor, action, { referralId: r.id, attorneyId: r.attorneyId });
    }
  });
}

/** Staff side. The referral must belong to the lead in the address. */
export function staffThread(db: Db, leadId: string, referralId: string) {
  const find = async (tx: Db) => (/^[0-9a-f-]{36}$/i.test(leadId) && /^[0-9a-f-]{36}$/i.test(referralId)
    ? (await tx.select({ r: referrals, lead: leads }).from(referrals).innerJoin(leads, eq(leads.id, referrals.leadId)).where(and(eq(referrals.id, referralId), eq(referrals.leadId, leadId))))[0] ?? null : null);
  return {
    async open(staffId: string) {
      const x = await find(db);
      if (!x) return null;
      await markRead(db, staffId, referralId);
      return { messages: (await threadOf(db, referralId)).map((m) => ({ ...m, at: m.at.toISOString() })), closed: Boolean(x.r.revokedAt) };
    },
    send: (staffId: string, body: string) =>
      db.transaction(async (t) => {
        const tx = t as unknown as Db;
        if (!(await find(tx)) || !(await lockCase(tx, leadId))) return "not_found" as const;
        const x = (await find(tx))!;
        if (x.r.revokedAt) return "closed" as const; // the firm can no longer read it
        if (containsContact(body, x.lead)) return "has_contact" as const;
        await post(tx, referralId, "ffc", staffId, body);
        await markRead(tx, staffId, referralId);
        await record(tx, leadId, staffId, "message.sent", { referralId });
        return "ok" as const;
      }),
  };
}

/** Firm messages nobody on this staff account has read, newest referrals first. One query. */
export const staffUnread = async (db: Db, staffId: string) =>
  ((await db.execute(sql`select r.lead_id as "leadId", r.id as "referralId", a.firm, count(*)::int as count from firm_messages m
    join referrals r on r.id = m.referral_id and r.revoked_at is null join attorneys a on a.id = r.attorney_id
    left join message_reads rd on rd.referral_id = r.id and rd.reader = ${staffId}
    where m.sender = 'firm' and m.seq > coalesce(rd.seq, 0) group by r.lead_id, r.id, a.firm, r.sent_at order by r.sent_at desc limit 200`)) as unknown as { rows: { leadId: string; referralId: string; firm: string; count: number }[] }).rows;

/** Part of a deletion request, in its transaction: what people typed goes; our own fixed notices stay. */
export async function eraseThreadRows(tx: Db, leadId: string) {
  await eraseDisputeNotes(tx, [leadId], ERASED_MESSAGE);
  const ids = (await tx.select({ id: referrals.id }).from(referrals).where(eq(referrals.leadId, leadId))).map((x) => x.id);
  if (!ids.length) return;
  await tx.update(firmMessages).set({ body: ERASED_MESSAGE }).where(and(inArray(firmMessages.referralId, ids), ne(firmMessages.from, "system")));
  await tx.update(firmNotes).set({ body: ERASED_MESSAGE }).where(inArray(firmNotes.referralId, ids));
}
