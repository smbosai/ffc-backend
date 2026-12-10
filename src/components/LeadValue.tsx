"use client";
// Staff only. See lib/value/lead-value: a sorting aid, never shown to the person or a firm.
import { Badge } from "@/components/ui/badge";
import { leadValue, valueInput } from "@/lib/value/lead-value";
import type { Lead } from "@/lib/types";

const STYLE = { high: "bg-violet-100 text-violet-900", medium: "bg-slate-100 text-slate-700", low: "bg-slate-50 text-slate-500" };
const LABEL = { high: "High", medium: "Medium", low: "Low" };

export function ValueBadge({ l }: { l: Lead }) {
  const v = leadValue(valueInput(l));
  if (!v.tier) return null;
  return <>
    <Badge className={`h-auto py-0.5 ${STYLE[v.tier]}`} title="Internal sorting aid">Value: {LABEL[v.tier]}</Badge>
    {v.urgent && <Badge className="h-auto bg-red-100 py-0.5 text-red-900">Deadline close</Badge>}
  </>;
}

export function ValueCard({ l }: { l: Lead }) {
  const v = leadValue(valueInput(l));
  return (
    <section className="rounded-xl bg-white p-3 shadow-sm">
      <h2 className="mb-1 flex flex-wrap items-center gap-2 font-semibold">Lead value <ValueBadge l={l} /></h2>
      <ul className="list-disc pl-5 text-sm">{v.drivers.map((d) => <li key={d}>{d}</li>)}</ul>
      <p className="mt-2 text-xs text-slate-500">Internal sorting aid ({v.version}). Not a valuation. Do not share it with the person or a firm.</p>
    </section>
  );
}
