// One row per charge, tied to a referral and the terms version it was sent under. Rows are never rewritten except to
// void or restore a signed-case fee; a refund is a separate negative "credit" row. SAMPLE MODE ONLY.
import { createHash } from "node:crypto";
import { containsContact } from "../messaging/threads";
import { referralState } from "../practice/referral-state";
import { store } from "../store";
import type { Referral } from "../types";
import { ALWAYS_CREDITED } from "./reasons";
import { billingOn, feeFor, namesReason, pinnedTerms, signedFeeOn } from "./terms";

export type ChargeType = "lead_fee" | "signed_fee" | "credit" | "adjustment";
export interface Dispute { note: string; by: string; at: string; resolution: "" | "kept" | "voided" | "adjusted" | "credited"; resolutionNote: string; resolvedBy: string }
export interface Charge {
  id: string; attorneyId: string; referralId: string; leadId: string; ref: string; type: ChargeType;
  amountCents: number; termsVersion: number; status: "accrued" | "disputed" | "void"; at: string; dispute?: Dispute;
  invoiceId?: string; // the invoice that has billed it (see ./invoices)
  policy?: string; // a credit the pinned terms do not name: "duplicate person"
}

const g = globalThis as unknown as { __ffcLedger?: Map<string, Charge> }; // key: referral + type, so nothing is charged twice
const rows = (): Map<string, Charge> => (g.__ffcLedger ??= new Map());

/** The only name for a lead on money screens and invoices: tells nothing about the person. */
export const leadRef = (referralId: string) => `R-${createHash("sha256").update(referralId).digest("hex").slice(0, 8).toUpperCase()}`;
export const charges = (attorneyId: string) => [...rows().values()].filter((c) => c.attorneyId === attorneyId).sort((a, b) => b.at.localeCompare(a.at));
/** What this referral has been billed, net of credits and adjustments. Billed, not necessarily paid. */
export const billedCents = (referralId: string) => [...rows().values()].filter((c) => c.referralId === referralId && c.status !== "void").reduce((n, c) => n + c.amountCents, 0);
/** Free text only: amounts and rows stay. */
export function eraseDisputeText(leadId: string) {
  for (const c of rows().values()) if (c.leadId === leadId && c.dispute) { c.dispute.note = ""; c.dispute.resolutionNote = ""; }
}
export const chargeOf = (referralId: string, type: ChargeType) => rows().get(`${referralId}:${type}`) ?? null;

const note = (c: Charge, actor: string, action: "billing.charged" | "billing.credited" | "billing.voided") =>
  store.record({ leadId: c.leadId, actor, action, detail: { attorneyId: c.attorneyId, referralId: c.referralId, type: c.type, cents: String(c.amountCents), terms: String(c.termsVersion) } });

async function add(r: Referral, type: ChargeType, amountCents: number, termsVersion: number, actor: string, policy?: string) {
  const key = `${r.id}:${type}`;
  if (rows().has(key) || amountCents === 0) return;
  const c: Charge = { id: crypto.randomUUID(), attorneyId: r.attorneyId, referralId: r.id, leadId: r.leadId, ref: leadRef(r.id), type, amountCents, termsVersion, status: "accrued", at: new Date().toISOString(), ...(policy ? { policy } : {}) };
  rows().set(key, c); // claimed before any await
  await note(c, actor, type === "credit" ? "billing.credited" : "billing.charged");
}

/** The firm acknowledged: the per-lead fee is owed. Safe to call twice. */
export async function chargeLeadFee(r: Referral, actor: string) {
  if (!billingOn()) return;
  const t = pinnedTerms(r.id, r.attorneyId), lead = await store.get(r.leadId);
  // One person, one firm, one fee: an earlier referral of this case to this firm that was billed and not credited stands.
  const same = new Set([r.leadId, ...(await store.caseOf(r.leadId)).map((x) => x.id)]);
  const billed = [...rows().values()].some((c) => same.has(c.leadId) && c.attorneyId === r.attorneyId && c.referralId !== r.id && c.type === "lead_fee" && c.status !== "void" && !chargeOf(c.referralId, "credit"));
  if (t && lead && !billed) await add(r, "lead_fee", feeFor(t, "leadFeeCents", lead.state, lead.source.practice), t.version, actor);
}

/** Two leads turned out to be one person: a firm billed for both keeps one fee (the live referral's, else the first). */
export async function creditDuplicates(leadIds: string[], actor: string) {
  const refs = (await Promise.all(leadIds.map((id) => store.referrals(id)))).flat();
  const fees = refs.filter((r) => { const c = chargeOf(r.id, "lead_fee"); return c && c.status !== "void" && !chargeOf(r.id, "credit"); })
    .sort((a, b) => Number(!!referralState(a.id).revokedAt) - Number(!!referralState(b.id).revokedAt) || a.sentAt.localeCompare(b.sentAt));
  const kept = new Set<string>();
  for (const r of fees) {
    if (kept.has(r.attorneyId)) await creditOnWithdraw(r, "duplicate_person", actor); // always credited (./reasons)
    else kept.add(r.attorneyId);
  }
}

/** The lead was taken back. An acknowledged lead stays billable unless the reason code is on the accepted terms' credit list (./reasons). */
export async function creditOnWithdraw(r: Referral, reason: string, actor: string) {
  const c = chargeOf(r.id, "lead_fee"), t = pinnedTerms(r.id, r.attorneyId);
  if (!c || c.status === "void" || !(ALWAYS_CREDITED.includes(reason) || t?.creditReasons.includes(reason))) return;
  if (c.status === "disputed") { c.status = "accrued"; c.dispute!.resolution = "credited"; } // the credit settles it
  const net = c.amountCents + (rows().get(`${r.id}:adjustment:lead_fee`)?.amountCents ?? 0);
  await add(r, "credit", -net, c.termsVersion, actor, t && !namesReason(t, reason) ? reason.replaceAll("_", " ") : undefined);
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
    const holder = live.find((r) => chargeOf(r.id, "signed_fee") && chargeOf(r.id, "signed_fee")!.status !== "void"); // already charged: keep it
    signer = marked.length === 1 ? marked[0] : holder ?? (live.length === 1 ? live[0] : null);
    if (!signer && live.length > 1) await store.record({ leadId, actor, action: "billing.signer_unclear", detail: { referrals: String(live.length) } });
  }
  for (const r of refs) {
    const c = chargeOf(r.id, "signed_fee");
    if (c && c.status !== "void" && r.id !== signer?.id) {
      if (c.status === "disputed") c.dispute!.resolution = "voided";
      c.status = "void"; await note(c, actor, "billing.voided");
    }
  }
  if (!signer) return;
  const existing = chargeOf(signer.id, "signed_fee"), t = pinnedTerms(signer.id, signer.attorneyId);
  if (existing) { if (existing.status === "void" && existing.dispute?.resolution !== "voided") { existing.status = "accrued"; await note(existing, actor, "billing.charged"); } }
  else if (t) await add(signer, "signed_fee", feeFor(t, "signedFeeCents", lead.state, lead.source.practice), t.version, actor);
}

// ---- Disputes sit on the charge itself, so they still work after a firm has lost access to the lead.

const byId = (attorneyId: string, chargeId: string) => [...rows().values()].find((c) => c.id === chargeId && c.attorneyId === attorneyId) ?? null;

export async function openDispute(attorneyId: string, chargeId: string, text: string, actor: string): Promise<"ok" | "not_found" | "not_disputable" | "has_contact"> {
  const c = byId(attorneyId, chargeId);
  if (!c) return "not_found";
  if ((c.type !== "lead_fee" && c.type !== "signed_fee") || c.status !== "accrued" || c.dispute || (c.type === "lead_fee" && chargeOf(c.referralId, "credit"))) return "not_disputable";
  const lead = await store.get(c.leadId);
  if (lead && containsContact(text, lead)) return "has_contact";
  c.status = "disputed";
  c.dispute = { note: text, by: actor, at: new Date().toISOString(), resolution: "", resolutionNote: "", resolvedBy: "" };
  await store.record({ leadId: c.leadId, actor, action: "billing.disputed", detail: { attorneyId, referralId: c.referralId, type: c.type } });
  return "ok";
}

/** FFC admin: keep the charge, void it, or lower it to `newCents` (an adjustment row carries the difference). */
export async function resolveDispute(attorneyId: string, chargeId: string, resolution: "keep" | "void" | "adjust", newCents: number, text: string, actor: string): Promise<"ok" | "not_found" | "bad_amount"> {
  const c = byId(attorneyId, chargeId);
  if (!c || c.status !== "disputed") return "not_found";
  if (resolution === "adjust" && !(Number.isInteger(newCents) && newCents >= 0 && newCents < c.amountCents)) return "bad_amount";
  c.status = resolution === "void" ? "void" : "accrued";
  Object.assign(c.dispute!, { resolution: resolution === "keep" ? "kept" : resolution === "void" ? "voided" : "adjusted", resolutionNote: text, resolvedBy: actor });
  if (resolution === "adjust") rows().set(`${c.referralId}:adjustment:${c.type}`, { ...c, id: crypto.randomUUID(), type: "adjustment", amountCents: newCents - c.amountCents, status: "accrued", at: new Date().toISOString(), dispute: undefined, invoiceId: undefined });
  await store.record({ leadId: c.leadId, actor, action: "billing.dispute_resolved", detail: { attorneyId, referralId: c.referralId, type: c.type, resolution, ...(resolution === "adjust" ? { cents: String(newCents) } : {}) } });
  return "ok";
}

/** What a referral shows: owed, under dispute, still open, or nothing to bill. */
export function billingStatus(referralId: string, final: boolean): "accrued" | "disputed" | "pending_outcome" | "not_billable" {
  const mine = [...rows().values()].filter((c) => c.referralId === referralId);
  if (mine.some((c) => c.status === "disputed")) return "disputed";
  if (mine.filter((c) => c.status === "accrued").reduce((n, c) => n + c.amountCents, 0) > 0) return "accrued";
  return mine.length || final ? "not_billable" : "pending_outcome";
}
