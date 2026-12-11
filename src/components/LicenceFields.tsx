"use client";
import { Input } from "@/components/ui/input";

export type LicenceDraft = { holder: string; number: string; verifiedOn: string; via: string; reverifyBy?: string };
export const EMPTY_LICENCE: LicenceDraft = { holder: "", number: "", verifiedOn: "", via: "" };

/** One state's bar licence, as an admin checked it. */
export function LicenceFields({ state, value, onChange }: { state: string; value: LicenceDraft; onChange: (v: LicenceDraft) => void }) {
  return (
    <fieldset className="flex flex-col gap-2"><legend className="text-sm text-muted-foreground">{state} bar license</legend>
      {([["holder", "Attorney or firm it belongs to", "text"], ["number", "License (bar) number", "text"], ["verifiedOn", "Date you checked it", "date"], ["via", `Where you checked (${state} bar lookup)`, "text"]] as const).map(([k, label, type]) => (
        <Input key={k} type={type} aria-label={`${state}: ${label}`} placeholder={label} value={value[k]} onChange={(e) => onChange({ ...value, [k]: e.target.value })} className="min-h-11 text-base" />))}
      <label className="flex flex-col gap-1 text-sm text-muted-foreground">Re-verify by (optional)
        <Input type="date" aria-label={`${state}: re-verify by`} value={value.reverifyBy ?? ""} onChange={(e) => onChange({ ...value, reverifyBy: e.target.value })} className="min-h-11 text-base text-foreground" /></label>
    </fieldset>
  );
}
