"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { NO_FILTERS, type Filters } from "@/lib/lead-filters";
import { PRACTICES, STATES } from "@/lib/practices";
import { STATUSES, STATUS_LABEL } from "@/lib/types";

const SELECT = "w-full [&>select]:h-9";
const Group = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <fieldset className="flex min-w-0 flex-col gap-1.5"><legend className="mb-1.5 text-xs font-medium text-muted-foreground">{title}</legend>{children}</fieldset>
);

/** Column 2. Search applies as you type; the rest apply with the button (and go into the URL). */
export function FilterPanel({ value, search, onSearch, onApply, sources }: { value: Filters; search: string; onSearch: (s: string) => void; onApply: (f: Filters) => void; sources: string[] }) {
  const [f, setF] = useState(value);
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => setF((s) => ({ ...s, [k]: v }));
  return (
    <form className="flex flex-col gap-5" onSubmit={(e) => { e.preventDefault(); onApply(f); }}>
      <h2 className="text-sm font-semibold">Filters</h2>
      <Group title="Search"><Input aria-label="Search by name, phone or lead ID" placeholder="Name, phone or lead ID" value={search} onChange={(e) => onSearch(e.target.value)} className="h-9" /></Group>
      <Group title="State">
        <NativeSelect aria-label="State" value={f.state} onChange={(e) => set("state", e.target.value)} className={SELECT}>
          <NativeSelectOption value="">All states</NativeSelectOption>{STATES.map((s) => <NativeSelectOption key={s}>{s}</NativeSelectOption>)}
        </NativeSelect>
      </Group>
      <Group title="Accident type">
        <NativeSelect aria-label="Accident type" value={f.practice} onChange={(e) => set("practice", e.target.value)} className={SELECT}>
          <NativeSelectOption value="">All types</NativeSelectOption>{PRACTICES.map((p) => <NativeSelectOption key={p.slug} value={p.slug}>{p.name}</NativeSelectOption>)}
        </NativeSelect>
      </Group>
      <Group title="Status">
        {STATUSES.map((s) => (
          <Label key={s} className="flex min-h-6 items-center gap-2 font-normal">
            <Checkbox checked={f.status.includes(s)} onCheckedChange={(on) => set("status", on ? [...f.status, s] : f.status.filter((x) => x !== s))} />{STATUS_LABEL[s]}
          </Label>
        ))}
      </Group>
      <Group title="Spam check">
        <Label className="flex min-h-6 items-center gap-2 font-normal">
          <Checkbox checked={f.spam === "yes"} onCheckedChange={(on) => set("spam", on ? "yes" : "")} />Possible spam
        </Label>
      </Group>
      <Group title="Language">
        <ToggleGroup type="single" variant="outline" size="sm" value={f.language} onValueChange={(v) => set("language", v as Filters["language"])} aria-label="Language">
          <ToggleGroupItem value="en">EN</ToggleGroupItem><ToggleGroupItem value="es">ES</ToggleGroupItem>
        </ToggleGroup>
      </Group>
      <Group title="Has a lawyer">
        <ToggleGroup type="single" variant="outline" size="sm" value={f.lawyer} onValueChange={(v) => set("lawyer", v as Filters["lawyer"])} aria-label="Has a lawyer">
          <ToggleGroupItem value="yes">Yes</ToggleGroupItem><ToggleGroupItem value="no">No</ToggleGroupItem><ToggleGroupItem value="unknown">Unknown</ToggleGroupItem>
        </ToggleGroup>
      </Group>
      <Group title="Date received">
        <Input type="date" aria-label="Received from" value={f.from} onChange={(e) => set("from", e.target.value)} className="h-9" />
        <Input type="date" aria-label="Received to" value={f.to} onChange={(e) => set("to", e.target.value)} className="h-9" />
      </Group>
      <Group title="Source page">
        <NativeSelect aria-label="Source page" value={f.source} onChange={(e) => set("source", e.target.value)} className={SELECT}>
          <NativeSelectOption value="">All pages</NativeSelectOption>{[...new Set([...sources, ...(f.source ? [f.source] : [])])].sort().map((s) => <NativeSelectOption key={s}>{s}</NativeSelectOption>)}
        </NativeSelect>
      </Group>
      <div className="flex gap-2">
        <Button type="submit" className="h-9">Apply Filters</Button>
        <Button type="button" variant="outline" className="h-9" onClick={() => { setF(NO_FILTERS); onSearch(""); onApply(NO_FILTERS); }}>Reset</Button>
      </div>
    </form>
  );
}
