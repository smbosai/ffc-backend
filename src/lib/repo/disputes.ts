// Disputes in Postgres: the same rules as ../billing/ledger (sample data). A dispute sits on the charge, so it still
// works after the firm lost access to the lead. A firm reaches a charge only through its own id; the case is locked, so
// a dispute and a credit cannot cross.
import { and, eq, inArray, sql } from "drizzle-orm";
import { auditEvents, charges, leads } from "../../db/schema";
import { containsContact } from "../messaging/threads";
import type { AuditAction } from "../types";
import type { Db } from "./firm";
import { lockCase } from "./referrals";

const uuid = /^[0-9a-f-]{36}$/i;
type Charge = typeof charges.$inferSelect;

/** `act` runs on the charge with its case locked, or "not_found". */
function onCharge<T extends string>(db: Db, attorneyId: string, chargeId: string, act: (tx: Db, c: Charge) => Promise<T>): Promise<T | "not_found"> {
  if (!uuid.test(chargeId) || !uuid.test(attorneyId)) return Promise.resolve("not_found");
  return db.transaction(async (t) => {
    const tx = t as unknown as Db;
    const mine = and(eq(charges.id, chargeId), eq(charges.attorneyId, attorneyId));
    const [seen] = await tx.select({ leadId: charges.leadId }).from(charges).where(mine);
    if (!seen || !(await lockCase(tx, seen.leadId))) return "not_found";
    const [c] = await tx.select().from(charges).where(mine).for("update");
    return c ? act(tx, c) : "not_found";
  });
}
const record = (tx: Db, c: Charge, actor: string, action: AuditAction, extra: Record<string, string> = {}) =>
  tx.insert(auditEvents).values({ leadId: c.leadId, actor, action, detail: { attorneyId: c.attorneyId, referralId: c.referralId, type: c.type, ...extra } });

export const openDispute = (db: Db, attorneyId: string, chargeId: string, note: string, actor: string) =>
  onCharge(db, attorneyId, chargeId, async (tx, c) => {
    if ((c.type !== "lead_fee" && c.type !== "signed_fee") || c.status !== "accrued" || c.dispute) return "not_disputable" as const;
    if (c.type === "lead_fee" && (await tx.select({ id: charges.id }).from(charges).where(and(eq(charges.referralId, c.referralId), eq(charges.type, "credit")))).length) return "not_disputable" as const;
    const [lead] = await tx.select().from(leads).where(eq(leads.id, c.leadId));
    if (lead && containsContact(note, lead)) return "has_contact" as const;
    await tx.update(charges).set({ status: "disputed", dispute: { note, by: actor, at: new Date().toISOString(), resolution: "", resolutionNote: "", resolvedBy: "" } }).where(eq(charges.id, c.id));
    await record(tx, c, actor, "billing.disputed");
    return "ok" as const;
  });

/** FFC admin: keep the charge, void it, or lower it to `newCents` (an adjustment row carries the difference). */
export const resolveDispute = (db: Db, attorneyId: string, chargeId: string, resolution: "keep" | "void" | "adjust", newCents: number, note: string, actor: string) =>
  onCharge(db, attorneyId, chargeId, async (tx, c) => {
    if (c.status !== "disputed" || !c.dispute) return "not_found" as const;
    if (resolution === "adjust" && !(Number.isInteger(newCents) && newCents >= 0 && newCents < c.amountCents)) return "bad_amount" as const;
    await tx.update(charges).set({ status: resolution === "void" ? "void" : "accrued", dispute: { ...c.dispute, resolution: resolution === "keep" ? "kept" : resolution === "void" ? "voided" : "adjusted", resolutionNote: note, resolvedBy: actor } }).where(eq(charges.id, c.id));
    if (resolution === "adjust") await tx.insert(charges).values({ attorneyId, referralId: c.referralId, leadId: c.leadId, type: "adjustment", adjusts: c.type, amountCents: newCents - c.amountCents, termsVersion: c.termsVersion });
    await record(tx, c, actor, "billing.dispute_resolved", { resolution, ...(resolution === "adjust" ? { cents: String(newCents) } : {}) });
    return "ok" as const;
  });

/** Open disputes across firms, for the staff follow-up list. */
export const openDisputes = (db: Db) =>
  db.execute(sql`select c.attorney_id as "attorneyId", a.firm, c.referral_id as "referralId", c.amount_cents as "amountCents" from charges c join attorneys a on a.id = c.attorney_id
    where c.status = 'disputed' order by c.at limit 200`) as unknown as Promise<{ rows: { attorneyId: string; firm: string; referralId: string; amountCents: number }[] }>;

/** Part of a deletion request: what people typed in a dispute can name the person. */
export const eraseDisputeNotes = (tx: Db, leadIds: string[], blank: string) =>
  tx.update(charges).set({ dispute: sql`${charges.dispute} || jsonb_build_object('note', ${blank}::text, 'resolutionNote', ${blank}::text)` }).where(and(inArray(charges.leadId, leadIds), sql`${charges.dispute} is not null`));
