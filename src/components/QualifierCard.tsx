"use client";
import { FAULTS, FAULT_LABEL } from "@/lib/types";
import { useState } from "react";
import { api } from "@/lib/client";
import { PRACTICES, STATES } from "@/lib/practices";
import type { Lead } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";

// The basic NON-medical questions only. No diagnoses, no records.
const YN = [["", "Unknown"], ["yes", "Yes"], ["no", "No"]] as const;

type Opts = readonly (readonly [string, string])[];
const control = "min-h-11 w-full text-base";
function Sel({ value, onChange, label, opts }: { value: string; onChange: (e: React.ChangeEvent<HTMLSelectElement>) => void; label: string; opts: Opts }) {
  return (
    <Label className="flex flex-col items-stretch gap-1 font-normal"><span className="text-muted-foreground">{label}</span>
      <NativeSelect value={value} onChange={onChange} className="w-full [&>select]:min-h-11 [&>select]:text-base">{opts.map(([v, t]) => <NativeSelectOption key={v} value={v}>{t}</NativeSelectOption>)}</NativeSelect></Label>
  );
}

export function QualifierCard({ lead, onSaved }: { lead: Lead; onSaved: () => void }) {
  const [f, setF] = useState({
    accidentType: lead.accidentType, accidentDate: lead.accidentDate, state: lead.state, city: lead.city,
    injured: lead.injured, treatment: lead.treatment, fault: lead.fault, represented: lead.represented, policeReport: lead.policeReport, language: lead.language,
  });
  const [msg, setMsg] = useState("");
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((s) => ({ ...s, [k]: e.target.value }));

  async function save() {
    setMsg("Saving…");
    const { status } = await api(`/api/v1/leads/${lead.id}`, { method: "PATCH", body: JSON.stringify(f) });
    setMsg(status === 200 ? "Saved." : "Could not save.");
    if (status === 200) onSaved();
  }
  // Keep a raw label the website sent even if it is not one of the 10 canonical types.
  const typeOpts: [string, string][] = [["", "—"], ...PRACTICES.map((p) => [p.name, p.name] as [string, string])];
  if (f.accidentType && !typeOpts.some(([v]) => v === f.accidentType)) typeOpts.push([f.accidentType, f.accidentType]);

  return (
    <section>
      <Card size="sm"><CardContent>
      <h2 className="font-semibold">Qualifier answers</h2>
      <p className="mb-2 text-xs text-slate-500">Basic, non-medical. {lead.qualifiedAt ? `Last updated by ${lead.qualifiedBy || "staff"}.` : "Not reviewed yet."}</p>
      <div className="grid grid-cols-2 gap-2">
        <div className="col-span-2"><Sel value={f.accidentType} onChange={set("accidentType")} label="Accident type" opts={typeOpts} /></div>
        <Label className="flex flex-col items-stretch gap-1 font-normal"><span className="text-muted-foreground">Accident date</span><Input type="date" value={f.accidentDate} onChange={set("accidentDate")} className={control} /></Label>
        <Sel value={f.language} onChange={set("language")}  label="Language" opts={[["en", "English"], ["es", "Español"]]} />
        <Sel value={f.state} onChange={set("state")}  label="State" opts={[["", "—"], ...STATES.map((s) => [s, s] as [string, string])]} />
        <Label className="flex flex-col items-stretch gap-1 font-normal"><span className="text-muted-foreground">City</span><Input value={f.city} onChange={set("city")} className={control} /></Label>
        <Sel value={f.injured} onChange={set("injured")}  label="Injured" opts={YN} />
        <Sel value={f.treatment} onChange={set("treatment")}  label="Got treatment" opts={[["", "Unknown"], ["yes", "Yes"], ["notyet", "Not yet"], ["no", "No"]]} />
        <Sel value={f.fault} onChange={set("fault")}  label="At fault" opts={[["", "Unknown"], ...FAULTS.filter((v) => v && v !== "partly" && v !== "unsure").map((v) => [v, FAULT_LABEL[v]] as [string, string])]} />
        <Sel value={f.represented} onChange={set("represented")}  label="Already has a lawyer" opts={YN} />
        <Sel value={f.policeReport} onChange={set("policeReport")}  label="Police report" opts={YN} />
      </div>
      <Button onClick={save} className="mt-3 min-h-11 px-4">Save answers</Button>
      {msg && <span role="status" className="ml-3 text-sm text-slate-600">{msg}</span>}
    </CardContent></Card>
    </section>
  );
}
