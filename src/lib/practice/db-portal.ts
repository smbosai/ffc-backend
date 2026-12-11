// The firm portal with a database. Only routes that call databaseFirmUser() open there; requirePractice() still refuses
// with a database, so anything not moved stays closed. The firm id always comes from
// the signed-in user's own row.
import { and, desc, eq } from "drizzle-orm";
import { db, withTxDb } from "@/db";
import { auditEvents, leads, referrals, user } from "@/db/schema";
import { requireFirmUser } from "../firm-users";
import { usingDatabase } from "../mode";
import { leadRef, statusOf } from "../billing/rows";
import { isFinal, type UpdateKind } from "../messaging/update-rules";
import { firmThreads, unreadCounts, visibleToFirm } from "../repo/threads";
import { openDispute } from "../repo/disputes";
import { firmRepo, type Db } from "../repo/firm";
import { chargesByReferral, firmCharges } from "../repo/ledger";
import { firmReferrals } from "../repo/referrals";
import { termsRepo } from "../repo/terms";
import { store } from "../store";
import type { AuditAction, ReferralOutcome } from "../types";
import type { PracticeActor } from "./store";

/** Bearer token only: a session cookie alone would let another site act as the signed-in person. */
export async function databaseFirmUser(req: Request): Promise<PracticeActor | null> {
  return usingDatabase() && req.headers.get("authorization")?.startsWith("Bearer ") ? requireFirmUser(req) : null;
}

const SUMMARY = ["accidentType", "state", "city", "accidentDate", "accidentWhen", "injured", "treatment", "language"] as const; // nothing identifying

export function databasePortal(actor: PracticeActor) {
  const firm = actor.practiceId, me = `practice:${actor.memberId}`;
  const day = (now: number) => new Date(now).toISOString().slice(0, 10);
  const audit = (action: AuditAction, leadId: string | null, detail: Record<string, string> = {}) =>
    db().insert(auditEvents).values({ leadId, actor: me, action, detail: { ...detail, attorneyId: firm, memberId: actor.memberId } });

  // Second wall: whatever the referral says, a firm sees a lead only while it is marked sent or signed. Filtered in
  // SQL, never through the capped staff list.
  const rows = async (referralId?: string) =>
    (await db().select({ r: referrals }).from(referrals).innerJoin(leads, eq(leads.id, referrals.leadId))
      .where(and(visibleToFirm(firm), referralId ? eq(referrals.id, referralId) : undefined))
      .orderBy(desc(referrals.sentAt))).map((x) => x.r);
  const plain = () => db() as unknown as Db;
  const myName = async () => (await db().select({ name: user.name }).from(user).where(and(eq(user.id, actor.memberId), eq(user.firmId, firm))))[0]?.name ?? "";
  const find = async (id: string) => (/^[0-9a-f-]{36}$/i.test(id) ? (await rows(id))[0] ?? null : null);
  const view = (r: typeof referrals.$inferSelect) => ({
    id: r.id, ref: leadRef(r.id), assignedAt: r.sentAt.toISOString(),
    acknowledgeBy: r.autoReassign && r.windowMs && !r.acknowledgedAt ? new Date(r.sentAt.getTime() + r.windowMs).toISOString() : null,
    acknowledgedAt: r.acknowledgedAt?.toISOString() ?? "", outcome: r.outcome,
    summary: Object.fromEntries(SUMMARY.map((k) => [k, r.snapshot[k] ?? ""])),
    final: isFinal({ outcome: r.outcome as ReferralOutcome }), unread: 0,
  });
  // Money is the owner's business only.
  const billed = async (list: (typeof referrals.$inferSelect)[]) => {
    const by = actor.memberRole === "owner" ? await chargesByReferral(db() as unknown as Db, list.map((r) => r.id)) : null;
    return list.map((r) => { const v = view(r); return { ...v, billing: by ? statusOf(by.get(r.id) ?? [], v.final) : null }; });
  };

  return {
    /** What the portal's first screen needs. */
    async home() {
      const record = await store.attorney(firm);
      const [member] = await db().select({ name: user.name }).from(user).where(eq(user.id, actor.memberId));
      const { terms, pause } = await withTxDb(async (d) => { // one connection: the open page asks every 20 seconds
        const repo = termsRepo(d as unknown as Db, firm);
        const next = (await repo.history()).find((t) => t.effectiveOn > day(Date.now()));
        return {
          terms: { accepted: (await repo.acceptedVersion()) !== null, due: next && !(await repo.acceptance(next.version)) ? { version: next.version, effectiveOn: next.effectiveOn } : null },
          pause: await firmRepo(d as unknown as Db, firm).pause(),
        };
      });
      const held = await rows();
      const unread = await unreadCounts(plain(), actor.memberId, held.filter((r) => r.acknowledgedAt).map((r) => r.id), "firm"); // the thread opens on acknowledge
      const list = (await billed(held)).map((v) => ({ ...v, unread: unread.get(v.id) ?? 0 })); // summaries only: contact details are read one at a time, so each read is audited
      await audit("practice.listed", null, { count: String(list.length) });
      return {
        role: actor.memberRole, firm: record?.firm ?? "", name: member?.name ?? "",
        coverage: { states: record?.states ?? [], accidentTypes: record?.accidentTypes ?? [], languages: record?.languages ?? [] },
        termsNeeded: !terms.accepted, termsDue: actor.memberRole === "owner" ? terms.due : null,
        receiving: !pause, pausedBy: pause?.by ?? "", resumeOn: pause?.resumeOn ?? "", referrals: list,
      };
    },
    has: async (referralId: string) => Boolean(await find(referralId)),
    async get(referralId: string) {
      const r = await find(referralId);
      if (!r) return null;
      const [v] = await billed([r]);
      if (!r.acknowledgedAt) return { ...v, contact: null, notes: [], messages: [] };
      await audit("practice.viewed", r.leadId, { referralId });
      const open = await firmThreads(plain(), firm).open(referralId, actor.memberId);
      return { ...v, contact: r.snapshot, notes: open?.notes ?? [], messages: open?.messages ?? [] };
    },
    message: async (referralId: string, body: string) => {
      const name = await myName();
      return withTxDb((d) => firmThreads(d as unknown as Db, firm).message(referralId, actor.memberId, name, body));
    },
    note: (referralId: string, body: string) => withTxDb((d) => firmThreads(d as unknown as Db, firm).note(referralId, actor.memberId, body)),
    outcome: async (referralId: string, kind: UpdateKind, date: string, reason: string) => {
      const name = await myName();
      return withTxDb((d) => firmThreads(d as unknown as Db, firm).outcome(referralId, actor.memberId, name, kind, date, reason));
    },
    async acknowledge(referralId: string) {
      const out = await withTxDb((d) => firmReferrals(d as unknown as Db, firm).acknowledge(referralId, me));
      return out === "already" ? "ok" : out;
    },
    decline: (referralId: string) => withTxDb((d) => firmReferrals(d as unknown as Db, firm).decline(referralId, me)),
    /** Owners only (the route checks): every version still open to them, with the exact words stored when published. */
    async terms() {
      return withTxDb(async (d) => {
        const repo = termsRepo(d as unknown as Db, firm);
        const current = (await repo.inForce())?.version;
        const versions = [];
        for (const t of (await repo.history()).filter((x) => x.version >= (current ?? 1)))
          versions.push({ version: t.version, effectiveOn: t.effectiveOn, current: t.version === current, text: t.renderedText, hash: t.textHash, acceptedAt: (await repo.acceptance(t.version))?.at.toISOString() ?? null });
        // The firm sees the reference, never the lead behind it.
        const ledger = (await firmCharges(d as unknown as Db, firm)).map(({ id, ref, type, amountCents, termsVersion, status, at, policy, dispute, invoiced }) => ({ id, ref, type, amountCents, termsVersion, status, at, policy, invoiced, dispute: dispute ? { note: dispute.note, resolution: dispute.resolution, resolutionNote: dispute.resolutionNote } : null }));
        return { versions, ledger };
      });
    },
    dispute: (chargeId: string, note: string) => withTxDb((d) => openDispute(d as unknown as Db, firm, chargeId, note, me)),
    async accept(version: number, hash: string, meta: { ip: string; userAgent: string }) {
      const out = await withTxDb((d) => termsRepo(d as unknown as Db, firm).accept(version, hash, { memberId: actor.memberId, ...meta }));
      return out === "already" ? "ok" : out === "changed" ? "text_changed" : out;
    },
  };
}
