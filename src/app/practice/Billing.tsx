"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { InvoiceView } from "@/components/InvoiceDocument";
import { dollars, LedgerList, type LedgerRow } from "@/components/LedgerList";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { practiceApi } from "./client";

type Version = { version: number; effectiveOn: string; current: boolean; text: string; hash: string; acceptedAt: string | null };

/** Owners: the terms in force (and any coming), accepting them, and the firm's own charges. */
export function Billing({ onAccepted, termsOnly = false }: { onAccepted: () => Promise<void>; termsOnly?: boolean }) {
  const [data, setData] = useState<{ versions: Version[]; ledger: LedgerRow[] } | null>(null);
  const [invoices, setInvoices] = useState<InvoiceView[] | null>(null);
  const [msg, setMsg] = useState("");
  const load = useCallback(async () => { const r = await practiceApi<{ versions: Version[]; ledger: LedgerRow[] }>("/billing"); if (r.status === 200) setData(r.data);
    if (termsOnly) return;
    const i = await practiceApi<{ invoices?: InvoiceView[] }>("/invoices"); setInvoices(i.data.invoices ?? []); }, [termsOnly]);
  useEffect(() => { void load(); }, [load]); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount
  if (!data) return <p className="p-2 text-sm text-muted-foreground">Loading…</p>;

  async function accept(v: Version) {
    const r = await practiceApi("/billing", { method: "POST", body: JSON.stringify({ version: v.version, hash: v.hash }) });
    setMsg(r.status === 200 ? "" : "That did not work. Reload and read the terms again.");
    await load(); await onAccepted();
  }

  return (
    <div className="flex flex-col gap-3">
      {data.versions.length === 0 && <p className="text-sm text-muted-foreground">No terms yet. FaultFreeClaims will publish them.</p>}
      {data.versions.map((v) => (
        <Card key={v.version} size="sm"><CardContent className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">Terms version {v.version}</h2><Badge variant="secondary">{v.current ? "In force" : `From ${v.effectiveOn}`}</Badge></div>
          <p className="text-sm whitespace-pre-line text-muted-foreground">{v.text}</p>
          {v.acceptedAt ? <p className="text-sm">Accepted {new Date(v.acceptedAt).toLocaleString()}.</p> : <Button className="min-h-11 self-start px-4" onClick={() => void accept(v)}>Accept terms</Button>}
        </CardContent></Card>
      ))}
      {msg && <p role="status" className="text-sm text-red-700">{msg}</p>}
      {termsOnly ? <p className="text-sm text-muted-foreground">Charges and invoices are not shown here yet.</p> : <>
      <Card size="sm"><CardContent className="flex flex-col gap-1"><h2 className="font-semibold">Invoices</h2>
        {!invoices ? <p className="text-sm text-muted-foreground">Loading…</p> : invoices.length === 0 && <p className="text-sm text-muted-foreground">No invoices yet.</p>}
        {invoices?.map((i) => <Link key={i.id} href={`/practice/invoices/${i.id}`} className="flex min-h-11 items-center gap-2 text-sm"><span className="mr-auto"><span className="font-mono">{i.number}</span> · {i.period}</span><Badge variant="secondary">{i.shown}</Badge><span className="font-mono">{dollars(i.totalCents)}</span></Link>)}
      </CardContent></Card>
      <Card size="sm"><CardContent className="flex flex-col gap-2"><h2 className="font-semibold">Charges</h2><LedgerList rows={data.ledger} action={(r) => (r.status === "accrued" && !r.dispute && (r.type === "lead_fee" || r.type === "signed_fee") ? <DisputeForm chargeId={r.id} onDone={load} /> : null)} /></CardContent></Card>
      </>}
    </div>
  );
}

function DisputeForm({ chargeId, onDone }: { chargeId: string; onDone: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState("");
  if (!open) return <Button variant="outline" className="min-h-11 self-start" onClick={() => setOpen(true)}>Dispute…</Button>;
  async function send(e: React.FormEvent) {
    e.preventDefault();
    const r = await practiceApi<{ error?: string }>("/billing", { method: "POST", body: JSON.stringify({ action: "dispute", chargeId, note }) });
    if (r.status === 200) await onDone();
    else setMsg(r.data.error === "has_contact" ? "Remove the person's phone or email from the note." : "This charge cannot be disputed.");
  }
  return (
    <form onSubmit={send} className="flex flex-col gap-1">
      <div className="flex gap-2"><Input aria-label="Why is this charge wrong?" placeholder="Why is this wrong?" required value={note} onChange={(e) => setNote(e.target.value)} className="min-h-11 text-base" /><Button type="submit" className="min-h-11">Send</Button></div>
      {msg && <p role="status" className="text-sm text-red-700">{msg}</p>}
    </form>
  );
}
