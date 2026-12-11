"use client";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { api } from "@/lib/client";
import { PRACTICES, STATES } from "@/lib/practices";
import { LedgerList, type LedgerRow } from "./LedgerList";

type Override = { state: string; practice: string; leadFeeCents: number | null; signedFeeCents: number | null };
type Version = { version: number; effectiveOn: string; current: boolean; text: string; acceptedAt: string | null; terms: { leadFeeCents: number; signedFeeCents: number; monthlyFeeCents: number; monthlyStart: string; monthlyEnd: string; billingDay: number; dueDays: number; prorate: boolean; overrides: Override[]; notes: string } };
type Data = { versions: Version[]; receivingAllowed: boolean; signedFee: boolean; ledger: LedgerRow[] };
const toDollars = (c: number) => (c / 100).toString();
const toCents = (v: string) => Math.round(Number(v || 0) * 100);
const ERRORS: Record<string, string> = { effective_date: "The effective date cannot be in the past, or before the previous version's.", amount: "Check the amounts.", billing_settings: "Billing day is 1 to 28 and due days 0 to 90.", override: "Each different price needs a state or an accident type, and an amount.", monthly_dates: "The monthly fee ends before it starts.", notice_required: "Give a reason for less than 7 days' notice." };

/** FFC admin: a firm's terms (flat fees only) and what it owes. A new version never edits an old one. */
export function TermsCard({ firmId }: { firmId: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [form, setForm] = useState<null | Record<"effectiveOn" | "lead" | "signed" | "monthly" | "monthlyStart" | "monthlyEnd" | "billingDay" | "dueDays" | "notes", string>>(null);
  const [overrides, setOverrides] = useState<Override[]>([]);
  const [o, setO] = useState({ state: "", practice: "", lead: "" });
  const [msg, setMsg] = useState("");
  const [why, setWhy] = useState("");
  const [prorate, setProrate] = useState(true);
  const load = useCallback(async () => { const r = await api<Data>(`/api/v1/attorneys/${firmId}/terms`); if (r.status === 200) setData(r.data); }, [firmId]);
  useEffect(() => { void load(); }, [load]); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount
  if (!data) return null; // not an admin, or billing is not available

  const latest = data.versions[0];
  const start = () => {
    const t = latest?.terms;
    setMsg(""); setWhy(""); setProrate(t?.prorate ?? true); setOverrides(t?.overrides ?? []);
    setForm({ effectiveOn: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10), lead: toDollars(t?.leadFeeCents ?? 0), signed: toDollars(t?.signedFeeCents ?? 0), monthly: toDollars(t?.monthlyFeeCents ?? 0), monthlyStart: t?.monthlyStart ?? "", monthlyEnd: t?.monthlyEnd ?? "", billingDay: String(t?.billingDay ?? 1), dueDays: String(t?.dueDays ?? 15), notes: "" });
  };
  async function publish(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    const r = await api<{ error?: string }>(`/api/v1/attorneys/${firmId}/terms`, { method: "POST", body: JSON.stringify({ effectiveOn: form.effectiveOn, leadFeeCents: toCents(form.lead), signedFeeCents: toCents(form.signed), monthlyFeeCents: toCents(form.monthly), monthlyStart: form.monthlyStart || undefined, monthlyEnd: form.monthlyEnd || undefined, billingDay: Number(form.billingDay), dueDays: Number(form.dueDays), notes: form.notes, overrides, prorate, noticeReason: why }) });
    if (r.status !== 201) { setMsg(ERRORS[r.data.error ?? ""] ?? "Could not publish."); return; }
    setForm(null); setMsg("Published. The firm's owner must accept it."); await load();
  }
  const field = (key: keyof NonNullable<typeof form>, label: string, type = "text") => (
    <Label className="flex flex-col items-start gap-1 font-normal">{label}
      <Input type={type} inputMode={type === "number" ? "decimal" : undefined} min={type === "number" ? 0 : undefined} step={type === "number" ? "0.01" : undefined} required={key === "effectiveOn"} value={form![key]} onChange={(e) => setForm({ ...form!, [key]: e.target.value })} className="min-h-11 text-base" /></Label>
  );

  return (
    <Card size="sm"><CardContent className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">Terms and charges</h2>{!data.receivingAllowed && <Badge className="bg-amber-100 text-amber-900">Terms not accepted: no new leads</Badge>}</div>
      <p className="rounded-lg border border-dashed p-2 text-xs text-muted-foreground">Sample data. Flat fees only. Pricing needs legal review in each state before real use.</p>
      {data.versions.length === 0 && <p className="text-sm text-muted-foreground">No terms yet, so this firm receives no leads.</p>}
      {data.versions.map((v) => (
        <details key={v.version} open={v.version === latest.version} className="text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center gap-2">Version {v.version} · from {v.effectiveOn} {v.current && <Badge variant="secondary">In force</Badge>} <span className="text-muted-foreground">{v.acceptedAt ? `accepted ${new Date(v.acceptedAt).toLocaleDateString()}` : "not accepted"}</span></summary>
          <p className="whitespace-pre-line text-muted-foreground">{v.text}</p>
        </details>
      ))}
      {!form ? <Button variant="outline" className="min-h-11 self-start" onClick={start}>New version</Button> : (
        <form onSubmit={publish} className="flex flex-col gap-2 border-t pt-3">
          <div className="grid gap-2 sm:grid-cols-2">
            {field("effectiveOn", "Effective from", "date")}
            {field("lead", "Fee per referred lead (USD)", "number")}
            {data.signedFee && <div>{field("signed", "Flat fee per signed case (USD)", "number")}<p className="text-xs text-amber-700">Requires counsel approval per state.</p></div>}
            {field("monthly", "Monthly fee (USD)", "number")}
            {toCents(form.monthly) > 0 && <>{field("monthlyStart", "Monthly fee starts", "date")}{field("monthlyEnd", "Monthly fee ends (optional)", "date")}</>}
            {toCents(form.monthly) > 0 && <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5" checked={prorate} onChange={(e) => setProrate(e.target.checked)} />Charge part months by the day</label>}
            {field("billingDay", "Billing day of month", "number")}
            {field("dueDays", "Days to pay", "number")}
          </div>
          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium">Different lead price for a state or accident type</legend>
            {overrides.map((x, i) => <p key={i} className="flex items-center gap-2 text-sm"><span className="mr-auto">{x.state || "Any state"} · {PRACTICES.find((p) => p.slug === x.practice)?.name ?? "any type"} · {x.leadFeeCents === null ? "" : `$${toDollars(x.leadFeeCents)}`}</span><Button type="button" variant="outline" className="min-h-11" onClick={() => setOverrides(overrides.filter((_, n) => n !== i))}>Remove</Button></p>)}
            <div className="flex flex-wrap gap-2">
              <NativeSelect aria-label="State" value={o.state} onChange={(e) => setO({ ...o, state: e.target.value })} className="[&>select]:min-h-11"><NativeSelectOption value="">Any state</NativeSelectOption>{STATES.map((s) => <NativeSelectOption key={s} value={s}>{s}</NativeSelectOption>)}</NativeSelect>
              <NativeSelect aria-label="Accident type" value={o.practice} onChange={(e) => setO({ ...o, practice: e.target.value })} className="[&>select]:min-h-11"><NativeSelectOption value="">Any type</NativeSelectOption>{PRACTICES.map((p) => <NativeSelectOption key={p.slug} value={p.slug}>{p.name}</NativeSelectOption>)}</NativeSelect>
              <Input aria-label="Lead price (USD)" placeholder="USD" type="number" min={0} step="0.01" value={o.lead} onChange={(e) => setO({ ...o, lead: e.target.value })} className="min-h-11 w-24 text-base" />
              <Button type="button" variant="outline" className="min-h-11" disabled={(!o.state && !o.practice) || !o.lead} onClick={() => { setOverrides([...overrides, { state: o.state, practice: o.practice, leadFeeCents: toCents(o.lead), signedFeeCents: null }]); setO({ state: "", practice: "", lead: "" }); }}>Add</Button>
            </div>
          </fieldset>
          {field("notes", "Billing notes (the firm sees these)")}
          {form.effectiveOn <= new Date().toISOString().slice(0, 10)
            ? <p role="alert" className="rounded-lg bg-amber-100 p-2 text-sm font-medium text-amber-900">This firm will stop receiving leads until its owner accepts.</p>
            : <p className="text-sm text-muted-foreground">This firm will stop receiving leads on {form.effectiveOn} unless its owner has accepted by then.</p>}
          {data.versions.some((v) => v.current) && form.effectiveOn < new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10) && ( // eslint-disable-line react-hooks/purity -- compares against today's date
            <Label className="flex flex-col items-start gap-1 font-normal">Why less than 7 days&apos; notice? (recorded)
              <Input required value={why} onChange={(e) => setWhy(e.target.value)} className="min-h-11 text-base" /></Label>
          )}
          <div className="flex gap-2"><Button type="submit" className="min-h-11 px-4">Publish version {(latest?.version ?? 0) + 1}</Button><Button type="button" variant="outline" className="min-h-11" onClick={() => setForm(null)}>Cancel</Button></div>
        </form>
      )}
      {msg && <p role="status" className="text-sm">{msg}</p>}
      <LedgerList rows={data.ledger} action={(r) => (r.status === "disputed" ? <ResolveForm firmId={firmId} row={r} onDone={load} /> : null)} />
    </CardContent></Card>
  );
}

function ResolveForm({ firmId, row, onDone }: { firmId: string; row: LedgerRow; onDone: () => Promise<void> }) {
  const [note, setNote] = useState("");
  const [amount, setAmount] = useState("");
  const [msg, setMsg] = useState("");
  async function settle(resolution: "keep" | "void" | "adjust") {
    const r = await api(`/api/v1/attorneys/${firmId}/disputes`, { method: "POST", body: JSON.stringify({ chargeId: row.id, resolution, note, ...(resolution === "adjust" ? { amountCents: toCents(amount) } : {}) }) });
    if (r.status === 200) await onDone(); else setMsg("Could not settle it. A new amount must be lower than the charge.");
  }
  return (
    <div className="flex flex-col gap-2 rounded-lg border p-2">
      <Input aria-label="Answer to the firm" placeholder="Answer to the firm (optional)" value={note} onChange={(e) => setNote(e.target.value)} className="min-h-11 text-base" />
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" className="min-h-11" onClick={() => void settle("keep")}>Keep charge</Button>
        <Button variant="outline" className="min-h-11" onClick={() => void settle("void")}>Void</Button>
        <Input aria-label="New amount (USD)" placeholder="USD" type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className="min-h-11 w-24 text-base" />
        <Button variant="outline" className="min-h-11" disabled={!amount} onClick={() => void settle("adjust")}>Adjust</Button>
      </div>
      {msg && <p role="status" className="text-sm text-red-700">{msg}</p>}
    </div>
  );
}
