"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/client";
import type { AdChannel, CostRow, Spend } from "@/lib/reports/spend";

// Labels are repeated here because lib/reports/spend is server code.
const LABEL: Record<AdChannel, string> = { google_ads: "Google Ads", meta: "Meta", lsa: "Local Services (LSA)", other: "Other ads" };
const usd = (cents: number) => `${cents < 0 ? "−" : ""}$${(Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: Math.abs(cents) % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const month = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

export function AdCosts({ costs, spend, billing, onChange }: { costs: CostRow[]; spend: Spend[]; billing: boolean; onChange: () => void }) {
  const [form, setForm] = useState({ month: new Date().toISOString().slice(0, 7), channel: "google_ads" as AdChannel, campaign: "", amount: "" });
  const [msg, setMsg] = useState("");

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const r = await api("/api/v1/reports/spend", { method: "POST", body: JSON.stringify(form) });
    if (r.status !== 200) return setMsg("Enter a month and an amount above 0, like 1250.50.");
    setForm({ ...form, campaign: "", amount: "" }); setMsg("Saved."); onChange();
  }
  async function remove(s: Spend) {
    if (!window.confirm(`Remove ${usd(s.cents)} for ${LABEL[s.channel]}, ${month(s.month)}?`)) return;
    const r = await api(`/api/v1/reports/spend?id=${s.id}`, { method: "DELETE" });
    setMsg(r.status === 200 ? "Removed." : "Could not remove it."); onChange();
  }
  const line = (label: string, count: number, per: number | null, spent: number | null) => (
    <div className="flex justify-between gap-2"><dt>{label}: <span className="tabular-nums">{count}</span></dt>
      <dd className="tabular-nums text-muted-foreground">{spent === null ? "—" : per === null ? "none yet" : `${usd(per)} each`}</dd></div>
  );

  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-semibold">Ad cost per case</h2>
      <p className="text-sm text-muted-foreground">By the month the person first arrived (their first request or tracked call), so recent months still change. Calls count only if CallRail reported them; Local Services is mostly calls, so without that its cost per case reads too high. “Billed” is fees charged to firms less credits.</p>
      {!costs.length && <p className="text-sm">No ad leads and no spend yet.</p>}
      {costs.map((r) => (
        <Card key={`${r.month}|${r.channel}`} size="sm"><CardContent className="flex flex-col gap-1 text-sm">
          <div className="flex flex-wrap justify-between gap-2 font-medium"><span>{month(r.month)} · {LABEL[r.channel]}</span>
            <span>{r.spendCents === null ? <span className="text-amber-700 dark:text-amber-400">No spend entered</span> : `Spent ${usd(r.spendCents)}`}</span></div>
          {r.calls > 0 && <p>Calls: <span className="tabular-nums">{r.calls}</span></p>}
          <dl>
            {line("Leads", r.leads, r.perLeadCents, r.spendCents)}
            {line("Qualified", r.qualified, r.perQualifiedCents, r.spendCents)}
            {line("Firm accepted", r.acknowledged, r.perAcknowledgedCents, r.spendCents)}
            {line("Signed", r.signed, r.perSignedCents, r.spendCents)}
          </dl>
          {billing && <p>Billed {usd(r.revenueCents)}{r.netCents !== null && <> · billed minus spend <strong className="tabular-nums">{usd(r.netCents)}</strong></>}</p>}
        </CardContent></Card>
      ))}
      <form onSubmit={save} className="flex flex-col gap-2">
        <h3 className="font-medium">Enter spend</h3>
        <div className="flex gap-2">
          <Input type="month" required aria-label="Month" value={form.month} onChange={(e) => setForm({ ...form, month: e.target.value })} className="min-h-11 flex-1 text-base" />
          <select aria-label="Channel" value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value as AdChannel })} className="min-h-11 flex-1 rounded-lg border bg-background px-2 text-base">
            {(Object.keys(LABEL) as AdChannel[]).map((c) => <option key={c} value={c}>{LABEL[c]}</option>)}
          </select>
        </div>
        <div className="flex gap-2">
          <Input aria-label="Campaign (optional)" placeholder="Campaign (optional)" value={form.campaign} onChange={(e) => setForm({ ...form, campaign: e.target.value })} className="min-h-11 flex-1 text-base" />
          <Input aria-label="Amount in US dollars" required inputMode="decimal" placeholder="USD" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} className="min-h-11 w-28 text-base" />
        </div>
        <Button type="submit" className="min-h-11 self-start">Save spend</Button>
        <p className="text-sm text-muted-foreground">Saving the same month, channel and campaign again replaces the amount.</p>
        {msg && <p role="status" className="text-sm">{msg}</p>}
      </form>
      {spend.length > 0 && (
        <ul className="text-sm">{spend.map((s) => (
          <li key={s.id} className="flex items-center justify-between gap-2 border-b">
            <span className="min-w-0 break-words">{month(s.month)} · {LABEL[s.channel]}{s.campaign && ` · ${s.campaign}`}: <span className="tabular-nums">{usd(s.cents)}</span></span>
            <Button variant="ghost" className="min-h-11" onClick={() => void remove(s)}>Remove</Button>
          </li>
        ))}</ul>
      )}
    </section>
  );
}
