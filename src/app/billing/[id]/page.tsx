"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useCallback, useEffect, useState } from "react";
import { InvoiceDocument, type InvoiceView } from "@/components/InvoiceDocument";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { api, getToken } from "@/lib/client";

const ERRORS: Record<string, string> = { stale: "A charge on this draft was disputed or voided. Discard it and generate drafts again.", bad_amount: "Check the amount.", reason_required: "Give a reason.", wrong_status: "That is not possible for this invoice now.", busy: "Another invoice is being issued. Try again.", provider_failed: "The payment provider did not accept it. Nothing changed." };

export default function StaffInvoice({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const [invoice, setInvoice] = useState<InvoiceView | null>(null);
  const [missing, setMissing] = useState(false);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState("");
  const load = useCallback(async () => {
    const r = await api<{ invoice?: InvoiceView }>(`/api/v1/billing/invoices/${id}`);
    setInvoice(r.data.invoice ?? null); setMissing(r.status !== 200);
  }, [id]);
  useEffect(() => {
    if (!getToken()) { router.replace("/sign-in"); return; }
    void load(); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount; state is set after the await
  }, [load, router]);

  if (missing) return <main className="p-6">Invoice not found, or you are not an admin. <Link href="/billing" className="underline">Back</Link></main>;
  if (!invoice) return <main className="p-6 text-sm text-muted-foreground">Loading…</main>;
  async function act(action: string, amountCents?: number) {
    const r = await api<{ error?: string }>(`/api/v1/billing/invoices/${id}`, { method: "POST", body: JSON.stringify({ action, reason, amountCents }) });
    setMsg(r.status === 200 ? "" : ERRORS[r.data.error ?? ""] ?? "That did not work.");
    if (r.status === 200) { setAmount(""); setReason(""); }
    await load();
  }
  const cents = Math.round(Number(amount || 0) * 100);
  const { status } = invoice;

  return (
    <main className="pb-safe flex flex-col gap-3 p-3 pb-8">
      <Link href="/billing" className="flex min-h-11 items-center self-start text-sm underline print:hidden">← Billing</Link>
      <InvoiceDocument invoice={invoice} />
      {(status !== "void" || invoice.paymentIssue) && (
        <Card size="sm" className="mx-auto w-full max-w-2xl print:hidden"><CardContent className="flex flex-col gap-2">
          {invoice.paymentIssue && <p role="alert" className="rounded-lg bg-amber-100 p-2 text-sm text-amber-900">{invoice.paymentIssue}</p>}
          <div className="flex flex-wrap gap-2">
            {status === "draft" && <Button className="min-h-11 px-4" onClick={() => void act("issue")}>Issue invoice</Button>}
            {status === "issued" && <Button className="min-h-11 px-4" onClick={() => void act("paid")}>Mark paid</Button>}
          </div>
          <Input aria-label="Reason" placeholder="Reason (the firm sees it on lines and credit notes)" value={reason} onChange={(e) => setReason(e.target.value)} className="min-h-11 text-base" />
          <p className="text-xs text-muted-foreground">No names or contact details of referred people in a reason.</p>
          <div className="flex flex-wrap gap-2">
            {status !== "paid" && <Button variant="outline" className="min-h-11" disabled={!reason.trim()} onClick={() => void act("void")}>{status === "draft" ? "Discard draft" : "Void invoice"}</Button>}
            <Input aria-label="Amount (USD)" placeholder="USD" type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className="min-h-11 w-28 text-base" />
            {status === "draft" ? <Button variant="outline" className="min-h-11" disabled={!reason.trim() || !cents} onClick={() => void act("add_line", cents)}>Add line (minus for a credit)</Button>
              : <Button variant="outline" className="min-h-11" disabled={!reason.trim() || cents <= 0} onClick={() => void act("credit_note", cents)}>Add credit note</Button>}
          </div>
          {msg && <p role="status" className="text-sm text-red-700">{msg}</p>}
        </CardContent></Card>
      )}
    </main>
  );
}
