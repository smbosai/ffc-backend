// One row per charge, tied to a referral and the terms version it was sent under. Rows are never rewritten except to
// void or restore a signed-case fee; a refund is a separate negative "credit" row. SAMPLE MODE ONLY.
import { createHash } from "node:crypto";
import { referralState } from "../practice/referral-state";
import { store } from "../store";
import type { Referral } from "../types";
import { billingOn, feeFor, pinnedTerms, signedFeeOn } from "./terms";

export type ChargeType = "lead_fee" | "signed_fee" | "credit";
export interface Charge {
  id: string; attorneyId: string; referralId: string; leadId: string; ref: string; type: ChargeType;
  amountCents: number; termsVersion: number; status: "accrued" | "void"; at: string;
}

const g = globalThis as unknown as { __ffcLedger?: Map<string, Charge> }; // key: referral + type, so nothing is charged twice
const rows = () => (g.__ffcLedger ??= new Map());

/** The only name for a lead on money screens and invoices: tells nothing about the person. */
export const leadRef = (referralId: string) => `R-${createHash("sha256").update(referralId).digest("hex").slice(0, 8).toUpperCase()}`;
export const charges = (attorneyId: string) => [...rows().values()].filter((c) => c.attorneyId === attorneyId).sort((a, b) => b.at.localeCompare(a.at));
export const chargeOf = (referralId: string, type: ChargeType) => rows().get(`${referralId}:${type}`) ?? null;

const note = (c: Charge, actor: string, action: "billing.charged" | "billing.credited" | "billing.voided") =>
  store.record({ leadId: c.leadId, actor, action, detail: { attorneyId: c.attorneyId, referralId: c.referralId, type: c.type, cents: String(c.amountCents), terms: String(c.termsVersion) } });

async function add(r: Referral, type: ChargeType, amountCents: number, termsVersion: number, actor: string) {
  const key = `${r.id}:${type}`;
  if (rows().has(key) || amountCents === 0) return;
  const c: Charge = { id: crypto.randomUUID(), attorneyId: r.attorneyId, referralId: r.id, leadId: r.leadId, ref: leadRef(r.id), type, amountCents, termsVersion, status: "accrued", at: new Date().toISOString() };
  rows().set(key, c); // claimed before any await
  await note(c, actor, type === "credit" ? "billing.credited" : "billing.charged");
}

/** The firm acknowledged: the per-lead fee is owed. Safe to call twice. */
export async function chargeLeadFee(r: Referral, actor: string) {
  if (!billingOn()) return;
  const t = pinnedTerms(r.id, r.attorneyId), lead = await store.get(r.leadId);
  // Never twice for one person: a firm already holding an uncredited fee for this case pays nothing more.
  const same = new Set((await store.caseOf(r.leadId)).map((x) => x.id));
  if ([...rows().values()].some((c) => c.attorneyId === r.attorneyId && c.type === "lead_fee" && c.referralId !== r.id && same.has(c.leadId) && !chargeOf(c.referralId, "credit"))) return;
  if (t && lead) await add(r, "lead_fee", feeFor(t, "leadFeeCents", lead.state, lead.source.practice), t.version, actor);
}

/** The lead was taken back. An acknowledged lead stays billable unless the reason code is on the accepted terms' credit list (./reasons). */
export async function creditOnWithdraw(r: Referral, reason: string, actor: string) {
  const c = chargeOf(r.id, "lead_fee"), t = pinnedTerms(r.id, r.attorneyId);
  if (c && t?.creditReasons.includes(reason)) await add(r, "credit", -c.amountCents, c.termsVersion, actor);
}

/**
 * Keep the signed-case fee in step with the lead: owed while the lead is Signed with one firm, void otherwise.
 * With several firms holding it and none marked as the signer, nothing is charged and staff are told in the audit.
 */
export async function syncSigned(leadId: string, actor: string) {
  if (!signedFeeOn()) return;
  const lead = await store.get(leadId);
  if (!lead) return;
  const refs = await store.referrals(leadId);
  let signer: Referral | null = null;
  if (lead.status === "signed") {
    const live = refs.filter((r) => !referralState(r.id).revokedAt && !["declined", "expired", "withdrawn"].includes(r.outcome));
    const marked = live.filter((r) => r.outcome === "signed");
    signer = marked.length === 1 ? marked[0] : live.length === 1 ? live[0] : null;
    if (!signer && live.length > 1) await store.record({ leadId, actor, action: "billing.signer_unclear", detail: { referrals: String(live.length) } });
  }
  for (const r of refs) {
    const c = chargeOf(r.id, "signed_fee");
    if (c && c.status === "accrued" && r.id !== signer?.id) { c.status = "void"; await note(c, actor, "billing.voided"); }
  }
  if (!signer) return;
  const existing = chargeOf(signer.id, "signed_fee"), t = pinnedTerms(signer.id, signer.attorneyId);
  if (existing) { if (existing.status === "void") { existing.status = "accrued"; await note(existing, actor, "billing.charged"); } }
  else if (t) await add(signer, "signed_fee", feeFor(t, "signedFeeCents", lead.state, lead.source.practice), t.version, actor);
}
