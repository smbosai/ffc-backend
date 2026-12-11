// One invoice per firm per month: the monthly fee plus every charge not yet billed. Draft -> issued -> paid, or void.
// "Overdue" is worked out from the due date. An issued invoice is never edited: later changes become lines on the next
// invoice, or a credit note. Lines name a lead only by its opaque reference. SAMPLE MODE ONLY.
import { store } from "../store";
import { amountDue, badCredit, badLine, displayStatus, monthly, pendingLines, today, total, view } from "./invoice-rules";
import { charges, type Charge } from "./ledger";
import { billingProvider, type PaymentEvent } from "./provider";
import { acceptanceOf, BILLING_DEFAULTS, billingOn, signedFeeOn, termsFor } from "./terms";

export interface Line {
  kind: "monthly" | "charge" | "reversal" | "credit_note" | "manual";
  text: string; ref: string; amountCents: number; termsVersion: number | null;
  chargeId?: string; previousInvoiceId?: string; creditNote?: string;
}
export interface CreditNote { number: string; amountCents: number; reason: string; at: string; by: string; appliedTo: string }
export interface Invoice {
  id: string; attorneyId: string; firm: string; period: string; number: string; status: "draft" | "issued" | "paid" | "void";
  lines: Line[]; createdAt: string; issuedAt: string; dueOn: string; paidAt: string; voidReason: string;
  externalId: string; creditNotes: CreditNote[];
  paymentIssue?: string; // for staff: a payment that did not match, or failed
}

type State = { invoices: Invoice[]; nextNumber: number; nextCredit: number; events: Set<string>; issuing?: boolean };
const g = globalThis as unknown as { __ffcInvoices?: State };
const state = (): State => (g.__ffcInvoices ??= { invoices: [], nextNumber: 1, nextCredit: 1, events: new Set() });

export const currentPeriod = () => today().slice(0, 7);
export const invoices = (attorneyId?: string) => state().invoices.filter((i) => !attorneyId || i.attorneyId === attorneyId).slice().reverse();
export const invoiceById = (id: string) => state().invoices.find((i) => i.id === id) ?? null;
export { amountDue, displayStatus, total, view };

export const monthlyLines = (attorneyId: string, period: string): Line[] =>
  monthly(termsFor(attorneyId), (v) => acceptanceOf(attorneyId, v)?.at.slice(0, 10), period);

const billable = (c: Charge) => c.type !== "signed_fee" || signedFeeOn();
const pending = (attorneyId: string, period: string): Line[] =>
  pendingLines(monthlyLines(attorneyId, period), charges(attorneyId).filter(billable), invoices(attorneyId), period);

const noteByNumber = (number: string) => state().invoices.flatMap((i) => i.creditNotes).find((n) => n.number === number);
const rowById = (attorneyId: string, id: string) => charges(attorneyId).find((c) => c.id === id);
function claim(i: Invoice) {
  for (const l of i.lines) {
    if (l.chargeId) { const c = rowById(i.attorneyId, l.chargeId); if (c) c.invoiceId = l.kind === "reversal" ? "" : i.id; }
    if (l.creditNote) noteByNumber(l.creditNote)!.appliedTo = i.id;
  }
}
/** Put everything an invoice had taken back up for billing. */
function release(i: Invoice) {
  for (const l of i.lines) {
    if (l.chargeId) { const c = rowById(i.attorneyId, l.chargeId); if (c) c.invoiceId = l.kind === "reversal" ? l.previousInvoiceId : undefined; }
    if (l.creditNote) noteByNumber(l.creditNote)!.appliedTo = "";
  }
}

const audit = (i: Invoice, actor: string, action: "invoice.drafted" | "invoice.changed" | "invoice.issued" | "invoice.paid" | "invoice.voided" | "invoice.credited" | "invoice.payment_unmatched", extra: Record<string, string> = {}) =>
  store.record({ leadId: null, actor, action, detail: { attorneyId: i.attorneyId, invoiceId: i.id, period: i.period, number: i.number, cents: String(total(i)), ...extra } });

export type DraftResult = Invoice | "exists" | "nothing";
export async function draftFor(attorneyId: string, period: string, actor: string): Promise<DraftResult> {
  if (state().invoices.some((i) => i.attorneyId === attorneyId && i.period === period && i.status !== "void")) return "exists";
  const lines = pending(attorneyId, period);
  if (lines.reduce((n, l) => n + l.amountCents, 0) <= 0) return "nothing"; // credits wait for something to set them against
  const i: Invoice = { id: crypto.randomUUID(), attorneyId, firm: "", period, number: "", status: "draft", lines, createdAt: new Date().toISOString(), issuedAt: "", dueOn: "", paidAt: "", voidReason: "", externalId: "", creditNotes: [] };
  state().invoices.push(i); claim(i); // both before any await, so nothing is billed twice
  i.firm = (await store.attorney(attorneyId))?.firm ?? "";
  await audit(i, actor, "invoice.drafted");
  return i;
}

export async function draftAll(period: string, actor: string): Promise<number> {
  if (!billingOn()) return 0;
  let n = 0;
  for (const a of await store.attorneys()) if (typeof (await draftFor(a.id, period, actor)) === "object") n++;
  return n;
}

type Result = "ok" | "wrong_status" | "stale" | "bad_amount" | "busy" | "provider_failed";

/** A one-off credit or charge on a draft, with the reason as its text. */
export async function addLine(i: Invoice, amountCents: number, reason: string, actor: string): Promise<Result> {
  if (i.status !== "draft") return "wrong_status";
  if (badLine(i, amountCents)) return "bad_amount";
  i.lines.push({ kind: "manual", text: reason, ref: "", amountCents, termsVersion: null });
  await audit(i, actor, "invoice.changed", { added: String(amountCents) });
  return "ok";
}

export async function issue(i: Invoice, actor: string): Promise<Result> {
  if (i.status !== "draft") return "wrong_status";
  // A charge disputed or voided since the draft was made must not be billed: make a new draft.
  const stale = () => i.lines.some((l) => l.kind === "charge" && rowById(i.attorneyId, l.chargeId!)?.status !== "accrued");
  if (stale()) return "stale";
  const dueDays = termsFor(i.attorneyId).filter((t) => t.effectiveOn <= today()).at(-1)?.dueDays ?? BILLING_DEFAULTS.dueDays;
  // The provider comes first: if it fails, the draft stays a draft and the number is not used. One issue at a time.
  if (state().issuing) return "busy";
  state().issuing = true;
  try {
    const number = `SAMPLE-${String(state().nextNumber).padStart(4, "0")}`;
    const dueOn = today(Date.now() + dueDays * 86_400_000);
    const { externalId } = await billingProvider().createInvoice({ number, firm: { id: i.attorneyId, name: i.firm }, currency: "usd", dueOn, lines: i.lines.map((l) => ({ text: [l.text, l.ref].filter(Boolean).join(" "), amountCents: l.amountCents })) });
    const meanwhile = (i.status as Invoice["status"]) !== "draft" ? "wrong_status" : stale() ? "stale" : null; // discarded or disputed while we waited
    if (meanwhile) { await billingProvider().voidInvoice(externalId); return meanwhile; }
    state().nextNumber++; // taken only on success, so numbers have no gaps
    Object.assign(i, { status: "issued", number, dueOn, externalId, issuedAt: new Date().toISOString() });
  } catch {
    return "provider_failed";
  } finally {
    state().issuing = false;
  }
  await audit(i, actor, "invoice.issued", { dueOn: i.dueOn });
  return "ok";
}

/** Void a draft or an unpaid invoice; its charges can be billed again. A paid invoice gets a credit note instead. */
export async function voidInvoice(i: Invoice, reason: string, actor: string): Promise<Result> {
  if (i.status !== "draft" && i.status !== "issued") return "wrong_status";
  if (i.creditNotes.length) return "wrong_status";
  const before = i.status;
  if (i.externalId) {
    try { await billingProvider().voidInvoice(i.externalId); } catch { return "provider_failed"; } // still open on both sides
    if (i.status !== before) return "wrong_status"; // paid while we waited
  }
  i.status = "void"; i.voidReason = reason;
  release(i);
  await audit(i, actor, "invoice.voided");
  return "ok";
}

export async function markPaid(i: Invoice, actor: string): Promise<Result> {
  if (i.status !== "issued") return "wrong_status";
  i.status = "paid"; i.paidAt = new Date().toISOString();
  await audit(i, actor, "invoice.paid");
  return "ok";
}

export async function creditNote(i: Invoice, amountCents: number, reason: string, actor: string): Promise<Result> {
  if (i.status !== "issued" && i.status !== "paid") return "wrong_status";
  if (badCredit(i, amountCents)) return "bad_amount";
  const number = `SAMPLE-CN-${String(state().nextCredit++).padStart(4, "0")}`;
  i.creditNotes.push({ number, amountCents, reason, at: new Date().toISOString(), by: actor, appliedTo: i.status === "issued" ? i.id : "" }); // unpaid: lowers this one
  await audit(i, actor, "invoice.credited", { creditNote: number, credit: String(amountCents) });
  return "ok";
}

const FAILED = "A payment attempt failed.";
/** A payment event from the provider (already signature-checked). Repeats of the same event do nothing. */
export async function paymentEvent(e: PaymentEvent): Promise<"ok" | "unknown"> {
  if (state().events.has(e.eventId)) return "ok";
  const i = state().invoices.find((x) => x.externalId === e.externalId);
  if (!i) return "unknown";
  state().events.add(e.eventId);
  const why = e.status === "payment_failed" ? (i.paymentIssue && i.paymentIssue !== FAILED ? i.paymentIssue : FAILED)
    : i.status !== "issued" ? `A payment arrived for an invoice that is ${i.status}. Check whether to refund it.`
    : e.currency !== "usd" || e.amountCents !== amountDue(i) ? "A payment arrived that does not match the amount due. It was not marked paid."
    : "";
  if (!why) {
    // A failed attempt is history once the money arrives; an earlier payment that did arrive may still need refunding.
    i.paymentIssue = i.paymentIssue && i.paymentIssue !== FAILED ? "Paid. An earlier payment that did not match also arrived: check whether to refund it." : undefined;
    await markPaid(i, "billing:provider");
  } else {
    i.paymentIssue = why;
    await audit(i, "billing:provider", "invoice.payment_unmatched", { status: e.status, paid: String(e.amountCents), currency: e.currency.slice(0, 3) });
  }
  return "ok";
}
