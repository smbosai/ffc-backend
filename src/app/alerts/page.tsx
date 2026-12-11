"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { api, clearToken, getToken } from "@/lib/client";

type Settings = { remindMin: number; staffMin: number; reassignMin: number };
type Data = {
  waiting: { referralId: string; leadId: string; firm: string; text: string; sentAt: string; autoReassign: boolean; staffAlertedAt: string }[];
  settings: Settings; smsOn: boolean; canEdit: boolean;
  outbox: { at: string; channel: string; to: string; text: string; audience: string }[];
  notSending?: string; // database only: "" when firm emails go out
};

export default function Alerts() {
  const router = useRouter();
  const [data, setData] = useState<Data | null>(null);
  const [form, setForm] = useState<Settings | null>(null);
  const [msg, setMsg] = useState("");
  const load = useCallback(async () => {
    const r = await api<Data>("/api/v1/alerts");
    if (r.status === 401) { clearToken(); router.replace("/sign-in"); return; }
    if (r.status !== 200) { setMsg("Firm alerts run on sample data only."); return; }
    setData(r.data); setForm((f) => f ?? r.data.settings);
  }, [router]);
  useEffect(() => {
    if (!getToken()) { router.replace("/sign-in"); return; }
    void load(); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount; state is set after the await
    const t = setInterval(() => void load(), 30_000);
    return () => clearInterval(t);
  }, [load, router]);

  async function save() {
    const r = await api("/api/v1/alerts", { method: "POST", body: JSON.stringify(form) });
    setMsg(r.status === 200 ? "Saved. New referrals use these times." : "Whole minutes, in order: reminder, then staff alert, then reassign (up to 120).");
    await load();
  }

  return (
    <div className="flex flex-1 flex-col">
      <header className="pt-safe sticky top-0 z-10 border-b bg-background">
        <div className="flex min-h-14 items-center gap-2 px-2"><SidebarTrigger className="md:hidden" /><h1 className="text-lg font-bold">Firm alerts</h1></div>
      </header>
      <main className="pb-safe flex max-w-2xl flex-col gap-3 p-3 pb-8">
        {msg && <p role="status" className="text-sm">{msg}</p>}
        {data?.notSending && <p role="alert" className="rounded-lg border border-amber-500 p-3 text-sm">Firms are not being emailed: {data.notSending}. Call them.</p>}
        <Card size="sm"><CardContent className="flex flex-col gap-1"><h2 className="font-semibold">Waiting on firms</h2>
          {data?.waiting.length === 0 && <p className="text-sm text-muted-foreground">Nobody is waiting.</p>}
          {data?.waiting.map((w) => (
            <Link key={w.referralId} href={`/leads/${w.leadId}`} className="flex min-h-11 flex-wrap items-center gap-2 text-sm">
              <span className="mr-auto">{w.firm} · {w.text} · since {new Date(w.sentAt).toLocaleTimeString()}</span>
              {w.staffAlertedAt && <Badge className="bg-red-100 text-red-900">Silent</Badge>}
              <Badge variant="secondary">{w.autoReassign ? "Moves by itself" : "Sent by hand"}</Badge>
            </Link>))}
        </CardContent></Card>
        {data?.canEdit && form && (
          <Card size="sm"><CardContent className="flex flex-col gap-2"><h2 className="font-semibold">Timings (minutes)</h2>
            <div className="flex flex-wrap items-end gap-2">
              {([["remindMin", "Reminder"], ["staffMin", "Staff alert"], ["reassignMin", "Reassign"]] as const).map(([k, label]) => (
                <Label key={k} className="flex flex-col items-start gap-1 font-normal">{label}<Input type="number" min={1} max={120} value={form[k]} onChange={(e) => setForm({ ...form, [k]: Number(e.target.value) })} className="min-h-11 w-24 text-base" /></Label>))}
              <Button className="min-h-11 px-4" onClick={() => void save()}>Save</Button>
            </div>
            <p className="text-xs text-muted-foreground">Texts to firms are {data.smsOn ? "on" : "off until counsel approves them"}.</p>
          </CardContent></Card>
        )}
        {data?.canEdit && data.notSending === undefined && (
          <Card size="sm"><CardContent className="flex flex-col gap-2"><h2 className="font-semibold">Outbox (nothing is really sent)</h2>
            {data.outbox.length === 0 && <p className="text-sm text-muted-foreground">No messages yet.</p>}
            {data.outbox.map((m, i) => (
              <div key={i} className="rounded-lg bg-muted p-2 text-sm">
                <p className="text-xs text-muted-foreground">{new Date(m.at).toLocaleTimeString()} · {m.channel} · {m.to}</p>
                <p className="break-all">{m.text}</p>
              </div>))}
          </CardContent></Card>
        )}
      </main>
    </div>
  );
}
