"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/client";
import type { Alert, OpsSettings, Problem } from "@/lib/ops/health";

type Data = { problems: Problem[]; alerts: Alert[]; settings: OpsSettings; sweeper: string; checks: string; emailOn: boolean; firmEmail?: string; rejected: number };
const BEAT: Record<string, string> = { ok: "Running", stalled: "STOPPED", never: "Has not run" };
const NUMBERS = [["quietHours", "Business hours with no website request"], ["unassignedMinutes", "Minutes a new lead may wait"], ["spamPercent", "Held as spam, % of a day"], ["intakeErrors", "Failed website requests in 10 minutes"]] as const;

export default function Page() {
  const [data, setData] = useState<Data | null>(null);
  const [s, setS] = useState<OpsSettings | null>(null);
  const [msg, setMsg] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void api<Data>("/api/v1/ops").then((r) => {
      if (r.status !== 200) return setFailed(true);
      setData(r.data); setS(r.data.settings);
    });
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const r = await api("/api/v1/ops", { method: "PUT", body: JSON.stringify(s) });
    setMsg(r.status === 200 ? "Saved." : "Check the times and numbers.");
  }

  return (
    <main className="pb-safe pt-safe mx-auto flex w-full max-w-2xl flex-col gap-4 p-3">
      <Link href="/" className="flex min-h-11 items-center text-sm underline">← Leads</Link>
      <h1 className="text-lg font-bold">System health</h1>
      {failed && <p role="alert" className="text-sm">Could not load. Admins only.</p>}
      {data && s && <>
        {!data.emailOn && <p role="alert" className="rounded-lg border border-amber-500 p-3 text-sm">Alert email is not set up: alerts are only listed here.</p>}
        {data.firmEmail && <p role="alert" className="rounded-lg border border-amber-500 p-3 text-sm">Firms are not being emailed about new leads: {data.firmEmail}.</p>}
        <section>
          <h2 className="font-semibold">Now</h2>
          {data.problems.length ? data.problems.map((p) => <Card key={p.condition} size="sm" className="my-2"><CardContent className="text-sm break-words">{p.text}</CardContent></Card>) : <p className="text-sm">No problems found.</p>}
          <p className="text-sm text-muted-foreground">Health checks: {BEAT[data.checks]} · Sweeper: {BEAT[data.sweeper]}</p>
          {data.rejected > 0 && <p className="text-sm text-muted-foreground">Rejected unauthenticated intake calls this hour: {data.rejected}</p>}
        </section>
        <section>
          <h2 className="font-semibold">Recent alerts</h2>
          {!data.alerts.length && <p className="text-sm">None.</p>}
          <ul className="text-sm">{data.alerts.map((a) => <li key={`${a.at}${a.condition}`} className="border-b py-2 break-words"><span className="text-muted-foreground">{new Date(a.at).toLocaleString()}</span><br />{a.text}</li>)}</ul>
        </section>
        <form onSubmit={save} className="flex flex-col gap-2">
          <h2 className="font-semibold">When to alert</h2>
          <div className="flex gap-2">
            {(["open", "close"] as const).map((k) => <label key={k} className="flex-1 text-sm">{k === "open" ? "Open (New York)" : "Close"}<Input type="time" required value={s[k]} onChange={(e) => setS({ ...s, [k]: e.target.value })} className="min-h-11 text-base" /></label>)}
          </div>
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={s.weekends} onChange={(e) => setS({ ...s, weekends: e.target.checked })} />Weekends are business days</label>
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={s.quietOn} onChange={(e) => setS({ ...s, quietOn: e.target.checked })} />Alert when the website goes quiet (turn on once requests are steady)</label>
          {NUMBERS.map(([k, label]) => <label key={k} className="flex items-center justify-between gap-2 text-sm">{label}<Input type="number" required value={s[k]} onChange={(e) => setS({ ...s, [k]: Number(e.target.value) })} className="min-h-11 w-24 text-base" /></label>)}
          <Button type="submit" className="min-h-11 self-start">Save</Button>
          {msg && <p role="status" className="text-sm">{msg}</p>}
        </form>
      </>}
    </main>
  );
}
