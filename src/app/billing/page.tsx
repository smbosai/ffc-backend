"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { dollars } from "@/components/LedgerList";
import type { InvoiceView } from "@/components/InvoiceDocument";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { api, getToken } from "@/lib/client";

export default function Billing() {
  const router = useRouter();
  const [list, setList] = useState<InvoiceView[] | null>(null);
  const [period, setPeriod] = useState("");
  const [now, setNow] = useState("");
  const [msg, setMsg] = useState("");
  const load = useCallback(async () => {
    const r = await api<{ invoices?: InvoiceView[]; period?: string }>("/api/v1/billing/invoices");
    if (r.status !== 200) { setMsg("Billing is for admins, and runs on sample data only."); setList([]); return; }
    setList(r.data.invoices ?? []); setNow(r.data.period ?? ""); setPeriod((p) => p || (r.data.period ?? ""));
  }, []);
  useEffect(() => {
    if (!getToken()) { router.replace("/sign-in"); return; }
    void load(); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount; state is set after the await
  }, [load, router]);

  async function generate() {
    const r = await api<{ drafted?: number }>("/api/v1/billing/invoices", { method: "POST", body: JSON.stringify({ period }) });
    setMsg(r.status === 201 ? (r.data.drafted ? `${r.data.drafted} draft(s) made. Review each one, then issue it.` : "Nothing new to bill for that month.") : "Choose this month or an earlier one.");
    await load();
  }

  return (
    <div className="flex flex-1 flex-col">
      <header className="pt-safe sticky top-0 z-10 border-b bg-background">
        <div className="flex min-h-14 items-center gap-2 px-2"><SidebarTrigger className="md:hidden" /><h1 className="text-lg font-bold">Billing</h1></div>
      </header>
      <main className="pb-safe flex max-w-2xl flex-col gap-3 p-3 pb-8">
        <Card size="sm"><CardContent className="flex flex-col gap-2">
          <div className="flex flex-wrap items-end gap-2">
            <Label className="flex flex-col items-start gap-1 font-normal">Month<Input type="month" max={now} value={period} onChange={(e) => setPeriod(e.target.value)} className="min-h-11 text-base" /></Label>
            <Button className="min-h-11 px-4" disabled={!period} onClick={() => void generate()}>Generate drafts</Button>
          </div>
          <p className="text-xs text-muted-foreground">One invoice per firm per month: the monthly fee plus everything not yet billed. Disputed charges are held back. A month still running is billed with what it has so far; later charges go on the next one.</p>
          {msg && <p role="status" className="text-sm">{msg}</p>}
        </CardContent></Card>
        {list?.length === 0 && <p className="text-sm text-muted-foreground">No invoices yet.</p>}
        <ul className="flex flex-col gap-2">{list?.map((i) => (
          <li key={i.id}><Link href={`/billing/${i.id}`} className="flex min-h-11 items-center gap-2 rounded-xl p-3 text-sm ring-1 ring-foreground/10">
            <div className="mr-auto min-w-0"><p className="truncate font-medium">{i.firm}</p><p className="text-xs text-muted-foreground"><span className="font-mono">{i.number || "no number yet"}</span> · {i.period}</p></div>
            <Badge variant="secondary" className={i.shown === "overdue" ? "bg-red-100 text-red-900" : ""}>{i.shown}</Badge>
            <span className="font-mono">{dollars(i.totalCents)}</span>
          </Link></li>))}</ul>
      </main>
    </div>
  );
}
