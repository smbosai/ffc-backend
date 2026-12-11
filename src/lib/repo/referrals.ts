// Sending a lead to a firm, and what happens to that referral, in Postgres. Everything that decides something runs in one
// transaction that takes its locks in this order: the person's case, the lead, the firm. Only `tx` is used inside.
import { isTestLead } from "../test-lead";
import { and, eq, inArray, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import * as schema from "../../db/schema";
import { referBlock } from "../moves";
import { covers, snapshotOf } from "../referrals";
import { DEFAULT_SHARED, isLive, liveBlock, type ReferralMethod, type ReferralOutcome, type Revoke, type ShareableField } from "../types";
import { startAlerts } from "./alerts";
import { chargeLeadFeeIn, creditIn } from "./ledger";
import { numberStopped } from "./do-not-contact";
import { firmRepo, type Db } from "./firm";
import { toAttorney, toLead, toReferral } from "./rows";
import { termsRepo } from "./terms";

const { aiSuggestions, attorneys, auditEvents, leads, referrals } = schema;

/** Whoever holds this may decide things about the case (all leads of one person) until their transaction ends. */
export const lockKey = (tx: Db, key: string) => tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);

/** Locks the case the lead belongs to NOW (a merge may move it while we wait), then the lead row. */
export async function lockCase(tx: Db, leadId: string) {
  for (;;) {
    const [seen] = await tx.select({ root: leads.duplicateOf }).from(leads).where(eq(leads.id, leadId));
    if (!seen) return null;
    const root = seen.root ?? leadId;
    await lockKey(tx, `case:${root}`);
    const [row] = await tx.select().from(leads).where(eq(leads.id, leadId)).for("update");
    if ((row.duplicateOf ?? leadId) === root) return { row, root };
  }
}
export const caseIds = async (tx: Db, root: string) => (await tx.select({ id: leads.id }).from(leads).where(or(eq(leads.id, root), eq(leads.duplicateOf, root)))).map((x) => x.id);
const record = (tx: Db, leadId: string, actor: string, action: (typeof auditEvents.$inferInsert)["action"], detail: Record<string, string>) =>
  tx.insert(auditEvents).values({ leadId, actor, action, detail });

export type SendInput = { fields: ShareableField[] | null; method: ReferralMethod; note: string; alsoReason?: string };

/** The only way a referral is created with a database. Same rules, same order and same answers as the sample store. */
export function sendReferral(db: Db, leadId: string, attorneyId: string, actor: string, o: SendInput, now = Date.now()) {
  return db.transaction(async (t) => {
    const tx = t as unknown as Db;
    const locked = await lockCase(tx, leadId);
    if (!locked) return "no_lead" as const;
    const [firm] = await tx.select().from(attorneys).where(eq(attorneys.id, attorneyId)).for("update"); // as license and pause changes do
    if (!firm) return "no_attorney" as const;
    const lead = toLead(locked.row), a = toAttorney(firm);
    if (isTestLead(lead)) return "test_lead" as const; // a go-live smoke test never reaches a firm
    if (!lead.consent.given) return "no_consent" as const;
    if (lead.erasure) return "erased" as const;
    const [optOut] = await tx.select({ id: auditEvents.id }).from(auditEvents).where(and(eq(auditEvents.leadId, leadId), eq(auditEvents.action, "sms.opt_out"))).limit(1);
    if (optOut || (await numberStopped(tx, lead.phone))) return "do_not_contact" as const;
    const [pending] = await tx.select({ id: aiSuggestions.id }).from(aiSuggestions).where(and(eq(aiSuggestions.leadId, leadId), eq(aiSuggestions.status, "pending"))).limit(1);
    if (pending) return "needs_review" as const;
    // One case, one referral: while any other lead of the same person is with a firm, this one goes to nobody.
    if (!locked.row.caseCheckedAt) return "duplicate" as const; // never looked up: it may be someone already with a firm
    const others = (await caseIds(tx, locked.root)).filter((id) => id !== leadId);
    if (others.length && (await tx.select().from(referrals).where(and(inArray(referrals.leadId, others), isNull(referrals.revokedAt)))).some((r) => isLive(r.outcome as ReferralOutcome))) return "duplicate" as const;
    const block = referBlock(lead); if (block) return block;
    if (!a.active) return "inactive" as const;
    const mine = firmRepo(tx, attorneyId);
    if (await mine.pause(now)) return "paused" as const;
    const termsVersion = await termsRepo(tx, attorneyId).acceptedVersion(now);
    if (termsVersion === null) return "no_terms" as const;
    if (!covers(a, lead)) return "not_a_match" as const;
    if (!(await mine.licenceOk(lead.state, now))) return "no_license" as const;
    const existing = (await tx.select().from(referrals).where(eq(referrals.leadId, leadId))).map((r) => ({ attorneyId: r.attorneyId, outcome: r.outcome as ReferralOutcome }));
    const live = liveBlock(existing, attorneyId, o.alsoReason); if (live) return live;
    const fields = o.fields ?? DEFAULT_SHARED;
    const [r] = await tx.insert(referrals).values({ leadId, attorneyId, sentBy: actor, method: o.method, sharedFields: fields, snapshot: snapshotOf(lead, fields), note: o.note, termsVersion, sentAt: new Date(now) }).returning();
    await tx.update(leads).set({ status: "sent_to_attorney", updatedAt: new Date(now) }).where(eq(leads.id, leadId));
    await record(tx, leadId, actor, "referral.created", { attorneyId, method: o.method, fields: fields.join(","), ...(o.alsoReason ? { alsoReason: o.alsoReason } : {}) });
    await startAlerts(tx, r);
    return toReferral(r, a.firm);
  });
}

/** Inside a transaction that already holds the case. False if someone else took it back first. */
export async function revokeIn(tx: Db, referralId: string, actor: string, o: Revoke): Promise<boolean> {
  const [r] = await tx.update(referrals).set({ revokedAt: new Date(), revokedReason: o.reason ?? "", excused: Boolean(o.excused), pausedBy: o.pausedBy ?? null, autoReassign: false, outcome: o.outcome, outcomeAt: new Date() })
    .where(and(eq(referrals.id, referralId), isNull(referrals.revokedAt), o.unopened ? and(isNull(referrals.acknowledgedAt), notInArray(referrals.outcome, ["accepted", "signed"])) : undefined)).returning({ leadId: referrals.leadId });
  if (r) await record(tx, r.leadId, actor, "referral.outcome", { referralId, outcome: o.outcome });
  // Taken back by us (not declined or timed out, which were never acknowledged): the credit goes in with it.
  if (r && o.outcome === "withdrawn") await creditIn(tx, referralId, o.reason ?? "", actor);
  return Boolean(r);
}

/** Every firm holding this lead loses it, with the audit rows. For use in the same transaction as a status change. */
export async function releaseAll(tx: Db, leadId: string, actor: string, detail: Record<string, string>): Promise<string[]> {
  const taken: string[] = [];
  for (const r of await tx.select().from(referrals).where(and(eq(referrals.leadId, leadId), isNull(referrals.revokedAt)))) {
    if (!(await revokeIn(tx, r.id, actor, { outcome: "withdrawn", reason: detail.reason }))) continue;
    await record(tx, leadId, actor, "practice.revoked", { ...detail, referralId: r.id, attorneyId: r.attorneyId });
    taken.push(r.id);
  }
  return taken;
}

export const revokeReferral = (db: Db, referralId: string, actor: string, o: Revoke) =>
  db.transaction(async (t) => {
    const tx = t as unknown as Db;
    const [r] = await tx.select({ leadId: referrals.leadId }).from(referrals).where(eq(referrals.id, referralId));
    return Boolean(r && (await lockCase(tx, r.leadId)) && (await revokeIn(tx, referralId, actor, o)));
  });

export type AckResult = "ok" | "already" | "not_found" | "not_live" | "window_closed" | "possible_spam";

/** One firm's referrals. TENANT ISOLATION: every statement filters on the firm's id, taken from the signed-in user. */
export function firmReferrals(db: Db, attorneyId: string) {
  const own = (id: string) => and(eq(referrals.id, id), eq(referrals.attorneyId, attorneyId));
  /** `act` runs with the case locked and the referral re-read. */
  const locked = <T>(referralId: string, act: (tx: Db, r: typeof referrals.$inferSelect, lead: typeof leads.$inferSelect) => Promise<T>): Promise<T | "not_found"> =>
    db.transaction(async (t) => {
      const tx = t as unknown as Db;
      const [seen] = await tx.select({ leadId: referrals.leadId }).from(referrals).where(own(referralId));
      const c = seen && (await lockCase(tx, seen.leadId));
      if (!c) return "not_found" as const;
      const [r] = await tx.select().from(referrals).where(own(referralId)).for("update");
      return r.revokedAt || !isLive(r.outcome as ReferralOutcome) ? ("not_found" as const) : act(tx, r, c.row);
    });
  return {
    /** What the firm still holds. */
    list: () => db.select().from(referrals).where(and(eq(referrals.attorneyId, attorneyId), isNull(referrals.revokedAt), ne(referrals.outcome, "declined"))),
    /** `confirmedBy`: an FFC admin records that the firm said yes by phone or email (the time window does not apply). */
    acknowledge: (referralId: string, actor: string, confirmedBy?: "phone" | "email", now = Date.now()): Promise<AckResult> =>
      locked(referralId, async (tx, r, lead): Promise<AckResult> => {
        if (lead.spamSuspect) return "possible_spam";
        if (lead.status !== "sent_to_attorney" && lead.status !== "signed") return "not_live";
        if (r.acknowledgedAt) return "already";
        if (!confirmedBy && r.autoReassign && r.windowMs && now > r.sentAt.getTime() + r.windowMs) return "window_closed";
        await tx.update(referrals).set({ acknowledgedAt: new Date(now), acknowledgedBy: actor, confirmedBy: confirmedBy ?? "", ...(r.outcome === "pending" ? { outcome: "accepted", outcomeAt: new Date(now) } : {}) }).where(own(referralId));
        await record(tx, r.leadId, actor, confirmedBy ? "referral.confirmed_by_staff" : "practice.acknowledged", { referralId, attorneyId, ...(confirmedBy ? { how: confirmedBy } : {}) });
        await chargeLeadFeeIn(tx, r, await caseIds(tx, lead.duplicateOf ?? lead.id), actor); // the fee, in the same transaction
        return "ok";
      }),
    /** Before acknowledging only: after that, a charge is disputed, not declined away. */
    decline: (referralId: string, actor: string): Promise<"ok" | "not_found" | "already_acknowledged"> =>
      locked(referralId, async (tx, r, lead) => {
        if (r.acknowledgedAt || r.outcome === "accepted" || r.outcome === "signed") return "already_acknowledged" as const;
        await revokeIn(tx, referralId, actor, { outcome: "declined" });
        await record(tx, r.leadId, actor, "practice.declined", { referralId, attorneyId });
        // Nobody else holds it: back to Qualified in the same step, so it is not left looking sent to a firm.
        const [other] = await tx.select({ id: referrals.id }).from(referrals).where(and(eq(referrals.leadId, r.leadId), isNull(referrals.revokedAt))).limit(1);
        if (!other && lead.status === "sent_to_attorney") {
          await tx.update(leads).set({ status: "qualified", updatedAt: new Date() }).where(eq(leads.id, r.leadId));
          await record(tx, r.leadId, "system:router", "lead.status_changed", { from: lead.status, to: "qualified" });
        }
        return "ok" as const;
      }),
  };
}
