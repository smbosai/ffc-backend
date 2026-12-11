"use client";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { PRACTICES, STATES } from "@/lib/practices";
import type { Attorney } from "@/lib/types";

export const StateBadges = ({ states }: { states: readonly string[] }) => <span className="inline-flex flex-wrap gap-1 align-middle">{states.map((s) => <Badge key={s} variant="outline" className="font-mono">{s}</Badge>)}</span>;

const GROUPS = [
  { key: "states", title: "States this firm receives leads for", options: STATES.map((s) => [s, s]), note: "Tick only states we have confirmed the firm is licensed in. At least one." },
  { key: "accidentTypes", title: "Accident types", options: PRACTICES.map((p) => [p.slug, p.name]), note: "Tick the types, or choose All types." },
  { key: "languages", title: "Languages", options: [["en", "English"], ["es", "Spanish"]], note: "At least one." },
] as const;
type Key = (typeof GROUPS)[number]["key"];

/** What a firm may be sent: the router's and the Refer dialog's source of truth. FFC admins edit it. */
export function CoverageCard({ firm, canEdit, onSave }: { firm: Attorney; canEdit: boolean; onSave: (patch: Record<Key, string[]> & { allAccidentTypes: boolean }) => Promise<boolean> }) {
  const [v, setV] = useState<Record<Key, string[]>>({ states: firm.states, accidentTypes: firm.accidentTypes, languages: firm.languages });
  const [msg, setMsg] = useState("");
  const [allTypes, setAllTypes] = useState(firm.accidentTypes.length === 0); // stored as an empty list, but only ever on purpose
  const next = { ...v, accidentTypes: allTypes ? [] : v.accidentTypes };
  const patch = { ...next, allAccidentTypes: allTypes };
  const changed = GROUPS.some((g) => [...next[g.key]].sort().join() !== [...firm[g.key]].sort().join());
  const incomplete = v.states.length === 0 || v.languages.length === 0 || (!allTypes && v.accidentTypes.length === 0);
  const toggle = (k: Key, x: string) => { setMsg(""); setV((s) => ({ ...s, [k]: s[k].includes(x) ? s[k].filter((y) => y !== x) : [...s[k], x] })); };

  return (
    <Card size="sm"><CardContent className="flex flex-col gap-4">
      {GROUPS.map((g) => (
        <fieldset key={g.key} disabled={!canEdit}>
          <legend className="font-semibold">{g.title}</legend>
          <p className="text-xs text-muted-foreground">{g.note}</p>
          <div className={g.key === "accidentTypes" ? "mt-1 grid sm:grid-cols-2" : "mt-1 flex flex-wrap gap-x-5"}>
            {g.key === "accidentTypes" && <Label className="flex min-h-11 items-center gap-2 font-semibold sm:col-span-2"><Checkbox checked={allTypes} onCheckedChange={() => { setMsg(""); setAllTypes(!allTypes); }} disabled={!canEdit} />All types</Label>}
            {!(g.key === "accidentTypes" && allTypes) && g.options.map(([value, text]) => (
              <Label key={value} className="flex min-h-11 items-center gap-2 font-normal"><Checkbox checked={v[g.key].includes(value)} onCheckedChange={() => toggle(g.key, value)} disabled={!canEdit} />{text}</Label>
            ))}
          </div>
        </fieldset>
      ))}
      <p className="text-xs text-muted-foreground">Unticking only stops new leads. Leads already referred stay with the firm.</p>
      {canEdit && <Button className="min-h-11 self-start px-4" disabled={!changed || incomplete}
        onClick={() => void onSave(patch).then((ok) => setMsg(ok ? "Saved." : "Could not save."))}>Save coverage</Button>}
      {msg && <p role="status" className="text-sm">{msg}</p>}
    </CardContent></Card>
  );
}
