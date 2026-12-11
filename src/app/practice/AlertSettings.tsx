"use client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { TIME_ZONES, type Prefs } from "@/lib/alerts/prefs";
import { practiceApi } from "./client";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const check = "flex min-h-11 items-center gap-2 text-sm";

export function AlertSettings() {
  const [p, setP] = useState<Prefs | null>(null);
  const [smsOn, setSmsOn] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    void practiceApi<{ prefs: Prefs; smsOn: boolean }>("/alerts").then((r) => { if (r.status === 200) { setP(r.data.prefs); setSmsOn(r.data.smsOn); } });
  }, []);
  if (!p) return <p className="p-2 text-sm text-muted-foreground">Loading…</p>;
  const set = (v: Partial<Prefs>) => { setP({ ...p, ...v }); setMsg(""); };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const r = await practiceApi("/alerts", { method: "POST", body: JSON.stringify(p) });
    setMsg(r.status === 200 ? "Saved." : "Check the hours, and give a mobile number for texts.");
  }

  return (
    <Card size="sm"><CardContent>
      <form onSubmit={save} className="flex flex-col gap-2">
        <h2 className="font-semibold">How you hear about new leads</h2>
        <p className="text-sm text-muted-foreground">Alerts say only the accident type and state. These are your own settings.</p>
        <label className={check}><input type="checkbox" className="h-5 w-5" checked={p.email} onChange={(e) => set({ email: e.target.checked })} />Email</label>
        <label className={check}><input type="checkbox" className="h-5 w-5" checked={p.sms} disabled={!smsOn} onChange={(e) => set({ sms: e.target.checked })} />Text message{smsOn ? "" : " (not available yet)"}</label>
        {p.sms && <Input aria-label="Mobile number" type="tel" placeholder="Mobile number" value={p.phone} onChange={(e) => set({ phone: e.target.value })} className="min-h-11 text-base" />}
        <fieldset><legend className="text-sm text-muted-foreground">On duty</legend>
          <div className="flex flex-wrap gap-x-4">{DAYS.map((d, i) => <label key={d} className={check}><input type="checkbox" className="h-5 w-5" checked={p.days.includes(i)} onChange={() => set({ days: p.days.includes(i) ? p.days.filter((x) => x !== i) : [...p.days, i] })} />{d}</label>)}</div>
        </fieldset>
        <div className="flex flex-wrap gap-2">
          <Label className="flex flex-col items-start gap-1 font-normal">From<Input type="time" required value={p.from} onChange={(e) => set({ from: e.target.value })} className="min-h-11 text-base" /></Label>
          <Label className="flex flex-col items-start gap-1 font-normal">To<Input type="time" required value={p.to} onChange={(e) => set({ to: e.target.value })} className="min-h-11 text-base" /></Label>
        </div>
        <p className="text-xs text-muted-foreground">The same time in both means all day. If nobody at the firm is on duty, the owners are emailed anyway.</p>
        <NativeSelect aria-label="Time zone" value={p.timeZone} onChange={(e) => set({ timeZone: e.target.value as Prefs["timeZone"] })} className="w-full [&>select]:min-h-11">
          {TIME_ZONES.map((z) => <NativeSelectOption key={z} value={z}>{z.split("/")[1].replace("_", " ")} time</NativeSelectOption>)}
        </NativeSelect>
        <Button type="submit" className="min-h-11 self-start px-4">Save</Button>
        {msg && <p role="status" className="text-sm">{msg}</p>}
      </form>
    </CardContent></Card>
  );
}
