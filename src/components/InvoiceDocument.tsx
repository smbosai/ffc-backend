"use client";
import { dollars } from "@/components/LedgerList";
import { Button } from "@/components/ui/button";

export type InvoiceView = {
  id: string; firm: string; number: string; period: string; status: string; shown: string; issuedAt: string; dueOn: string; paidAt: string;
  totalCents: number; dueCents: number; lines: { text: string; ref: string; amountCents: number; termsVersion: number | null }[];
  creditNotes: { number: string; amountCents: number; reason: string; at: string }[];
  paymentIssue?: string; // staff view only
};

/** The invoice as a page that prints cleanly: "Print or save as PDF" uses the browser, so no PDF library is needed. */
export function InvoiceDocument({ invoice: i }: { invoice: InvoiceView }) {
  return (
    <article className="mx-auto flex w-full max-w-2xl flex-col gap-4 bg-white p-4 text-sm text-black print:p-0">
      <p className="rounded border border-dashed border-amber-500 p-2 text-xs">SAMPLE INVOICE. Not a bill. Do not pay it. Amounts and terms are placeholders.</p>
      <header className="flex justify-between gap-3">
        <div><p className="text-lg font-bold">FaultFreeClaims</p><p className="text-xs">We connect people with attorneys. We are not a law firm.</p></div>
        <div className="text-right"><p className="font-mono font-semibold">{i.number || "DRAFT"}</p><p className="capitalize">{i.shown}</p></div>
      </header>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
        <dt>Billed to</dt><dd className="text-right">{i.firm}</dd>
        <dt>Period</dt><dd className="text-right">{i.period}</dd>
        {i.issuedAt && <><dt>Issued</dt><dd className="text-right">{i.issuedAt.slice(0, 10)}</dd><dt>Due</dt><dd className="text-right">{i.dueOn}</dd></>}
        {i.paidAt && <><dt>Paid</dt><dd className="text-right">{i.paidAt.slice(0, 10)}</dd></>}
      </dl>
      <table className="w-full border-collapse">
        <thead><tr className="border-b text-left"><th className="py-1">Description</th><th className="py-1 text-right">Amount</th></tr></thead>
        <tbody>{i.lines.map((l, n) => (
          <tr key={n} className="border-b align-top">
            <td className="py-1">{l.text}<div className="text-xs text-neutral-600">{[l.ref && <span key="r" className="font-mono">{l.ref}</span>, l.termsVersion ? ` terms v${l.termsVersion}` : ""]}</div></td>
            <td className="py-1 text-right font-mono">{dollars(l.amountCents)}</td>
          </tr>))}</tbody>
        <tfoot>
          <tr><th className="py-1 text-left">Total</th><td className="py-1 text-right font-mono font-semibold">{dollars(i.totalCents)}</td></tr>
          {i.status === "issued" && i.dueCents !== i.totalCents && <tr><th className="py-1 text-left">Due after credit notes</th><td className="py-1 text-right font-mono font-semibold">{dollars(i.dueCents)}</td></tr>}
        </tfoot>
      </table>
      {i.creditNotes.map((c) => <p key={c.number}>Credit note <span className="font-mono">{c.number}</span> · {c.at.slice(0, 10)} · {dollars(c.amountCents)} · {c.reason}</p>)}
      <Button variant="outline" className="min-h-11 self-start print:hidden" onClick={() => window.print()}>Print or save as PDF</Button>
    </article>
  );
}
