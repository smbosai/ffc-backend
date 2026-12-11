"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { DAYS, TIME_ZONES, type Schedule } from "@/lib/routing/schedule";

const ERRORS: Record<string, string> = {
  days: "Each open day needs an opening time before its closing time.", no_open_day: "Open at least one day, or choose 24/7.",
  vacations: "Each vacation needs a first and last day, in order.", caps: "Caps are whole numbers, 0 or more.",
};
const BOX = "h-11 w-full min-w-0 text-base";

/** Hours, vacation and (for FFC admins) caps. `onSave` returns an error code, or null when saved. */
export function ScheduleCard({ schedule, caps, onSave }: { schedule: Schedule; caps: boolean; onSave: (next: object) => Promise<string | null> }) {
  const [s, setS] = useState(schedule);
  const [msg, setMsg] = useState("");
  const set = <K extends keyof Schedule>(k: K, v: Schedule[K]) => { setS((x) => ({ ...x, [k]: v })); setMsg(""); };
  const day = (i: number, v: Schedule["days"][number]) => set("days", s.days.map((d, j) => (j === i ? v : d)));
  async function save() {
    const { dailyCap, monthlyCap, ...own } = s;
    const error = await onSave(caps ? { ...own, dailyCap, monthlyCap } : own);
    setMsg(error ? ERRORS[error] ?? "Could not save. Try again." : "Saved.");
  }
  return (
    <Card size="sm"><CardContent className="flex flex-col gap-3">
      <h2 className="font-semibold">Hours{caps ? ", vacation and caps" : " and vacation"}</h2>
      <p className="text-muted-foreground">New leads are only assigned automatically while the firm is open. Hours cannot run past midnight; use 12:00 AM to 11:59 PM or 24/7.</p>
      <Label className="flex min-h-11 items-center gap-2 font-normal"><Checkbox checked={s.always} onCheckedChange={(on) => set("always", Boolean(on))} />Open 24 hours, every day</Label>
      <Label className="flex flex-col items-start gap-1 font-normal">Time zone
        <NativeSelect value={s.tz} onChange={(e) => set("tz", e.target.value as Schedule["tz"])} className="w-full [&>select]:h-11 [&>select]:text-base">
          {TIME_ZONES.map((z) => <NativeSelectOption key={z} value={z}>{z.replace("America/", "").replace("_", " ")}</NativeSelectOption>)}
        </NativeSelect>
      </Label>
      {!s.always && DAYS.map((name, i) => (
        <div key={name} className="grid grid-cols-[4.5rem_1fr_1fr] items-center gap-2">
          <Label className="flex min-h-11 items-center gap-2 font-normal"><Checkbox checked={Boolean(s.days[i])} onCheckedChange={(on) => day(i, on ? { open: "09:00", close: "17:00" } : null)} />{name}</Label>
          {s.days[i] ? <>
            <Input type="time" aria-label={`${name} opens`} value={s.days[i]!.open} onChange={(e) => day(i, { ...s.days[i]!, open: e.target.value })} className={BOX} />
            <Input type="time" aria-label={`${name} closes`} value={s.days[i]!.close} onChange={(e) => day(i, { ...s.days[i]!, close: e.target.value })} className={BOX} />
          </> : <span className="col-span-2 text-muted-foreground">Closed</span>}
        </div>
      ))}
      <h3 className="font-medium">Vacation</h3>
      {s.vacations.map((v, i) => (
        <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-center gap-2">
          <Input type="date" aria-label="First day away" value={v.from} onChange={(e) => set("vacations", s.vacations.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))} className={BOX} />
          <Input type="date" aria-label="Last day away" value={v.to} onChange={(e) => set("vacations", s.vacations.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)))} className={BOX} />
          <Button variant="outline" className="min-h-11" aria-label="Remove these dates" onClick={() => set("vacations", s.vacations.filter((_, j) => j !== i))}>×</Button>
        </div>
      ))}
      <Button variant="outline" className="min-h-11 self-start" onClick={() => set("vacations", [...s.vacations, { from: "", to: "" }])}>Add dates away</Button>
      {caps && (
        <div className="grid grid-cols-2 gap-2">
          {([["dailyCap", "Leads a day"], ["monthlyCap", "Leads a month"]] as const).map(([k, label]) => (
            <Label key={k} className="flex flex-col items-start gap-1 font-normal">{label}
              <Input type="number" min={0} inputMode="numeric" value={s[k] || ""} placeholder="No cap" onChange={(e) => set(k, Number(e.target.value))} className={BOX} />
            </Label>
          ))}
        </div>
      )}
      <Button className="min-h-11 self-start" onClick={() => void save()}>Save hours</Button>
      {msg && <p role="status" className="text-sm">{msg}</p>}
    </CardContent></Card>
  );
}
