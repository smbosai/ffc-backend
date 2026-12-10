"use client";
import Link from "next/link";
import { use, useEffect, useState } from "react";
import { InvoiceDocument, type InvoiceView } from "@/components/InvoiceDocument";
import { practiceApi } from "../../client";

export default function FirmInvoice({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [invoice, setInvoice] = useState<InvoiceView | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    void practiceApi<{ invoice?: InvoiceView }>(`/invoices/${id}`).then((r) => { setInvoice(r.data.invoice ?? null); setMissing(r.status !== 200); });
  }, [id]);
  return (
    <main className="p-3 pb-8">
      <Link href="/practice" className="flex min-h-11 items-center self-start text-sm underline print:hidden">← Firm portal</Link>
      {invoice ? <InvoiceDocument invoice={invoice} /> : <p className="text-sm text-muted-foreground">{missing ? "Invoice not found. Sign in to the portal as an owner." : "Loading…"}</p>}
    </main>
  );
}
