// The ledger in Postgres: the same rules as ../billing/ledger (sample data). The fee is written in the transaction that
// records the acknowledge, and the credit in the transaction that takes the referral back, so neither can be lost.
// Callers hold the case lock. The signed-case fee does not exist with a database.
import { and, desc, eq, inArray } from "drizzle-orm";
import * as schema from "../../db/schema";
import { ALWAYS_CREDITED } from "../billing/reasons";
import { leadRef } from "../billing/rows";
import { feeFor, namesReason, type Terms } from "../billing/terms";
import type { Db } from "./firm";

const { auditEvents, charges, firmTerms, leads, referrals } = schema;
type Row = typeof charges.$inferSelect;

const termsAt = async (tx: Db, attorneyId: string, version: number): Promise<Terms | null> => {
  const [t] = await tx.select().from(firmTerms).where(and(eq(firmTerms.attorneyId, attorneyId), eq(firmTerms.version, version)));
  return t ? { ...t.fields, attorneyId, version, createdAt: t.createdAt.toISOString(), createdBy: t.createdBy, alwaysCredited: t.alwaysCredited } : null;
};
const audit = (tx: Db, actor: string, action: "billing.charged" | "billing.credited", c: Row) =>
  tx.insert(auditEvents).values({ leadId: c.leadId, actor, action, detail: { attorneyId: c.attorneyId, referralId: c.referralId, type: c.type, cents: String(c.amountCents), terms: String(c.termsVersion) } });
async function add(tx: Db, actor: string, v: typeof charges.$inferInsert) {
  if (!v.amountCents) return;
  const [c] = await tx.insert(charges).values(v).onConflictDoNothing().returning();
  if (c) await audit(tx, actor, c.type === "credit" ? "billing.credited" : "billing.charged", c);
}

/** The firm acknowledged: the per-lead fee is owed. `caseIds`: every lead of this person. Safe to call twice. */
export async function chargeLeadFeeIn(tx: Db, r: typeof referrals.$inferSelect, caseIds: string[], actor: string) {
  const t = r.termsVersion === null ? null : await termsAt(tx, r.attorneyId, r.termsVersion);
  const [lead] = await tx.select({ state: leads.state, practice: leads.sourcePractice }).from(leads).where(eq(leads.id, r.leadId));
  if (!t || !lead) return;
  // One person, one firm, one fee: an earlier referral of this case to this firm that was billed and not credited stands.
  const theirs = await tx.select().from(charges).where(and(eq(charges.attorneyId, r.attorneyId), inArray(charges.leadId, [...new Set([r.leadId, ...caseIds])])));
  const credited = new Set(theirs.filter((c) => c.type === "credit").map((c) => c.referralId));
  if (theirs.some((c) => c.referralId !== r.id && c.type === "lead_fee" && c.status !== "void" && !credited.has(c.referralId))) return;
  await add(tx, actor, { attorneyId: r.attorneyId, referralId: r.id, leadId: r.leadId, type: "lead_fee", amountCents: feeFor(t, "leadFeeCents", lead.state, lead.practice), termsVersion: t.version });
}

/** The referral was taken back. An acknowledged lead stays billable unless the reason code is on the credit list. */
export async function creditIn(tx: Db, referralId: string, reason: string, actor: string) {
  const mine = await tx.select().from(charges).where(eq(charges.referralId, referralId)).for("update");
  const fee = mine.find((c) => c.type === "lead_fee");
  if (!fee || fee.status === "void") return;
  const t = await termsAt(tx, fee.attorneyId, fee.termsVersion);
  if (!(ALWAYS_CREDITED.includes(reason) || (t && namesReason(t, reason)))) return;
  if (fee.status === "disputed") await tx.update(charges).set({ status: "accrued", dispute: { ...fee.dispute!, resolution: "credited" } }).where(eq(charges.id, fee.id)); // the credit settles it
  const net = fee.amountCents + (mine.find((c) => c.type === "adjustment" && c.adjusts === "lead_fee")?.amountCents ?? 0);
  await add(tx, actor, { attorneyId: fee.attorneyId, referralId, leadId: fee.leadId, type: "credit", amountCents: -net, termsVersion: fee.termsVersion, policy: t && !namesReason(t, reason) ? reason.replaceAll("_", " ") : null });
}

/** Two leads turned out to be one person: a firm billed for both keeps one fee (the live referral's, else the first). */
export async function creditDuplicatesIn(tx: Db, leadIds: string[], actor: string) {
  const refs = await tx.select().from(referrals).where(inArray(referrals.leadId, leadIds));
  const rows = await tx.select().from(charges).where(inArray(charges.leadId, leadIds));
  const credited = new Set(rows.filter((c) => c.type === "credit").map((c) => c.referralId));
  const billed = new Set(rows.filter((c) => c.type === "lead_fee" && c.status !== "void" && !credited.has(c.referralId)).map((c) => c.referralId));
  const kept = new Set<string>();
  for (const r of refs.filter((x) => billed.has(x.id)).sort((a, b) => Number(!!a.revokedAt) - Number(!!b.revokedAt) || a.sentAt.getTime() - b.sentAt.getTime())) {
    if (kept.has(r.attorneyId)) await creditIn(tx, r.id, "duplicate_person", actor);
    else kept.add(r.attorneyId);
  }
}

/** One firm's rows, newest first, in the shape the screens use. */
export const firmCharges = async (db: Db, attorneyId: string) =>
  (await db.select().from(charges).where(eq(charges.attorneyId, attorneyId)).orderBy(desc(charges.at))).map((c) => ({
    id: c.id, attorneyId, referralId: c.referralId, leadId: c.leadId, ref: leadRef(c.referralId), type: c.type, amountCents: c.amountCents,
    termsVersion: c.termsVersion, status: c.status, at: c.at.toISOString(), policy: c.policy ?? undefined, dispute: c.dispute ?? undefined, invoiced: Boolean(c.invoiceId),
  }));

/** The rows behind these referrals, by referral. */
export const chargesByReferral = async (db: Db, referralIds: string[]) =>
  Map.groupBy(referralIds.length ? await db.select().from(charges).where(inArray(charges.referralId, referralIds)) : [], (c) => c.referralId);
