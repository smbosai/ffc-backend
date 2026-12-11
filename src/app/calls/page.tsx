"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/client";
import type { CallChannel, TrackingNumber } from "@/lib/calls";

// Labels are repeated here because lib/calls is server code.
const LABEL: Record<CallChannel, string> = { lsa: "Local Services (LSA)", google_ads: "Google Ads", meta: "Meta", organic: "Organic search", gbp: "Google Business Profile", other: "Other" };
type Row = { id: string; at: string; channel: CallChannel; answered: boolean; seconds: number; last4: string; campaign: string };

export default function Page() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [numbers, setNumbers] = useState<TrackingNumber[] | null>(null);
  const [msg, setMsg] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void api<{ unmatched: Row[]; numbers?: TrackingNumber[] }>("/api/v1/calls").then((r) => {
      if (r.status !== 200) return setFailed(true);
      setRows(r.data.unmatched); setNumbers(r.data.numbers ?? null);
    });
  }, []);
  const change = (i: number, patch: Partial<TrackingNumber>) => setNumbers(numbers!.map((n, j) => (j === i ? { ...n, ...patch } : n)));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const r = await api<{ numbers: TrackingNumber[] }>("/api/v1/calls", { method: "PUT", body: JSON.stringify({ numbers: numbers!.filter((n) => n.number.trim()) }) });
    if (r.status !== 200) return setMsg("Use 10-digit numbers, each listed once.");
    setNumbers(r.data.numbers); setMsg("Saved. This applies to calls from now on.");
  }

  return (
    <main className="pb-safe pt-safe mx-auto flex w-full max-w-2xl flex-col gap-4 p-3">
      <Link href="/" className="flex min-h-11 items-center text-sm underline">← Leads</Link>
      <h1 className="text-lg font-bold">Calls without a lead</h1>
      <p className="text-sm text-muted-foreground">Callers whose number matches no lead. Only the last four digits are kept here: find the call in CallRail to ring back, then add the person as a lead and it will match.</p>
      {failed && <p role="alert" className="text-sm">Could not load calls. Not available yet with a database.</p>}
      {rows && !rows.length && <p className="text-sm">None.</p>}
      <ul className="text-sm">{rows?.map((c) => (
        <li key={c.id} className="flex flex-wrap justify-between gap-2 border-b py-2">
          <span>{new Date(c.at).toLocaleString()} · {c.last4 ? `ends ${c.last4}` : "number hidden"}</span>
          <span className="text-muted-foreground">{LABEL[c.channel]} · {c.answered ? `answered, ${Math.round(c.seconds / 60)} min` : "missed"}</span>
        </li>
      ))}</ul>
      {numbers && (
        <form onSubmit={save} className="flex flex-col gap-2">
          <h2 className="font-semibold">Tracking numbers</h2>
          <p className="text-sm text-muted-foreground">Which channel each CallRail number belongs to. A number not listed is guessed from what CallRail says.</p>
          {numbers.map((n, i) => (
            <div key={i} className="flex gap-2">
              <Input aria-label="Tracking number" inputMode="tel" value={n.number} onChange={(e) => change(i, { number: e.target.value })} className="min-h-11 flex-1 text-base" />
              <select aria-label="Channel" value={n.channel} onChange={(e) => change(i, { channel: e.target.value as CallChannel })} className="min-h-11 flex-1 rounded-lg border bg-background px-2 text-base">
                {(Object.keys(LABEL) as CallChannel[]).map((c) => <option key={c} value={c}>{LABEL[c]}</option>)}
              </select>
            </div>
          ))}
          <div className="flex gap-2">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setNumbers([...numbers, { number: "", channel: "lsa" }])}>Add number</Button>
            <Button type="submit" className="min-h-11">Save</Button>
          </div>
          {msg && <p role="status" className="text-sm">{msg}</p>}
        </form>
      )}
    </main>
  );
}
