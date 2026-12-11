// What goes on a month's invoice, and what an invoice adds up to. Pure, so sample data and the database bill alike.
import type { Charge } from "./ledger";
import type { CreditNote, Invoice, Line } from "./invoices";
import type { Terms } from "./terms";

export const today = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);
export const total = (i: Pick<Invoice, "lines">) => i.lines.reduce((n, l) => n + l.amountCents, 0);
export const amountDue = (i: Invoice) => (i.status === "issued" ? total(i) - i.creditNotes.reduce((n, c) => n + c.amountCents, 0) : 0);
export const displayStatus = (i: Invoice, now = Date.now()) => (i.status === "issued" && today(now) > i.dueOn ? "overdue" : i.status);
export const view = (i: Invoice) => ({ ...i, totalCents: total(i), dueCents: amountDue(i), shown: displayStatus(i) });
export const daysIn = (period: string) => new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0)).getUTCDate();

/** The monthly fee for `period`: only days on which accepted terms with a fee were in force, charged by the day. */
export function monthly(versions: Terms[], acceptedOn: (version: number) => string | undefined, period: string): Line[] {
  const n = daysIn(period), days = new Map<Terms, number>();
  for (let d = 1; d <= n; d++) {
    const day = `${period}-${String(d).padStart(2, "0")}`;
    const t = versions.filter((v) => v.effectiveOn <= day).at(-1);
    const agreed = t ? acceptedOn(t.version) : undefined;
    if (t && t.monthlyFeeCents && agreed && agreed <= day && t.monthlyStart <= day && (!t.monthlyEnd || day <= t.monthlyEnd)) days.set(t, (days.get(t) ?? 0) + 1);
  }
  const all = [...days];
  return (all.at(-1)?.[0].prorate === false ? all.slice(-1) : all).map(([t, count]) => ({
    kind: "monthly" as const, ref: "", termsVersion: t.version,
    text: t.prorate && count < n ? `Monthly fee, ${period} (${count} of ${n} days)` : `Monthly fee, ${period}`,
    amountCents: t.prorate ? Math.round((t.monthlyFeeCents * count) / n) : t.monthlyFeeCents,
  }));
}

const NAME: Record<Charge["type"], string> = { lead_fee: "Lead fee", signed_fee: "Signed case fee", credit: "Credit", adjustment: "Adjustment" };
type Row = Pick<Charge, "id" | "type" | "status" | "at" | "ref" | "amountCents" | "termsVersion" | "invoiceId">;

/** Everything owed for `period` that is on no invoice yet. `rows`: the firm's billable charges. Disputed ones are held back. */
export function pendingLines(monthlyFee: Line[], rows: Row[], theirs: Invoice[], period: string): Line[] {
  const end = `${period}-${String(daysIn(period)).padStart(2, "0")}`;
  const lines: Line[] = [...monthlyFee];
  for (const c of rows.filter((x) => x.at.slice(0, 10) <= end).sort((a, b) => a.at.localeCompare(b.at))) {
    if (c.status === "accrued" && !c.invoiceId) lines.push({ kind: "charge", text: NAME[c.type], ref: c.ref, amountCents: c.amountCents, termsVersion: c.termsVersion, chargeId: c.id });
    // Voided after it was billed (dispute upheld, or Signed undone): give it back on this invoice.
    const billed = c.invoiceId ? theirs.find((i) => i.id === c.invoiceId) : null;
    if (c.status === "void" && billed && (billed.status === "issued" || billed.status === "paid"))
      lines.push({ kind: "reversal", text: `Reversal of ${NAME[c.type].toLowerCase()} on ${billed.number}`, ref: c.ref, amountCents: -c.amountCents, termsVersion: c.termsVersion, chargeId: c.id, previousInvoiceId: billed.id });
  }
  for (const i of theirs.filter((x) => x.status === "paid"))
    for (const n of i.creditNotes.filter((x: CreditNote) => !x.appliedTo)) lines.push({ kind: "credit_note", text: `Credit note ${n.number} (${i.number})`, ref: "", amountCents: -n.amountCents, termsVersion: null, creditNote: n.number });
  return lines;
}

export const badLine = (i: Invoice, amountCents: number) => !Number.isInteger(amountCents) || amountCents === 0 || Math.abs(amountCents) > 10_000_000 || total(i) + amountCents < 0;
export const badCredit = (i: Invoice, amountCents: number) => !Number.isInteger(amountCents) || amountCents <= 0 || amountCents > total(i) - i.creditNotes.reduce((n, c) => n + c.amountCents, 0);
