"use client";
import { isTestLead } from "@/lib/test-lead";
import Link from "next/link";
import { ListPlus, Phone, Send, Scale } from "lucide-react";
import { StatusBadge } from "@/components/StatusBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Sla } from "@/components/Sla";
import { ValueBadge } from "@/components/LeadValue";
import { age, isLate } from "@/lib/lead-filters";
import type { Lead } from "@/lib/types";

const place = (l: Lead) => [l.city, l.state].filter(Boolean).join(", ") || "Place unknown";
const type = (l: Lead) => l.accidentType || "Type unknown";
const tel = (l: Lead) => `tel:${l.phone.replace(/[^\d+]/g, "")}`;
const Flags = ({ l }: { l: Lead }) => (
  <>
    {l.represented === "yes" && <Badge className="h-auto bg-amber-100 py-0.5 text-amber-900"><Scale />Has a lawyer</Badge>}
    {isTestLead(l) && <Badge className="h-auto bg-violet-100 py-0.5 text-violet-900">TEST</Badge>}
    {l.spamSuspect && <Badge className="h-auto bg-amber-100 py-0.5 text-amber-900">Possible spam</Badge>}
    {l.doNotContact && <Badge className="h-auto bg-red-100 py-0.5 text-red-900">{l.newAfterStop ? "Asked to stop before: new request" : "Do not contact"}</Badge>}
    {l.duplicateOf && <Badge className="h-auto bg-slate-200 py-0.5 text-slate-800">Duplicate</Badge>}
    {l.relatedTo && <Badge className="h-auto whitespace-normal bg-amber-100 py-0.5 text-amber-900">Related lead: check if same person</Badge>}
  </>
);

export function Age({ l, now }: { l: Lead; now: number }) {
  const late = isLate(l, now);
  return (
    <span title={new Date(l.createdAt).toLocaleString()} className={`shrink-0 font-mono text-xs ${late ? "font-semibold text-amber-700" : "text-muted-foreground"}`}>
      {age(l.createdAt, now)}{late && <span className="sr-only"> (waiting more than 5 minutes)</span>}
    </span>
  );
}

/** `compact` = icon buttons for the table, so the three stay on one row. */
function Actions({ l, compact = false }: { l: Lead; compact?: boolean }) {
  const text = compact ? "sr-only" : "";
  const size = compact ? "size-9 p-0" : "h-9";
  const noRefer = isTestLead(l) ? "Test lead: never sent to a firm" : l.doNotContact ? "Do not contact" : l.spamSuspect ? "Possible spam: clear the flag first" : l.represented === "yes" ? "Already has a lawyer" : "";
  return (
    <div className={`flex gap-2 ${compact ? "" : "flex-wrap"}`}>
      {l.doNotContact
        ? <Button variant="outline" className={size} disabled title="Do not contact"><Phone /><span className={text}>Call</span></Button>
        : <Button asChild variant="outline" className={size}><a href={tel(l)} title="Call"><Phone /><span className={text}>Call</span></a></Button>}
      {noRefer
        ? <Button variant="outline" className={size} disabled title={noRefer}><Send /><span className={text}>Refer</span></Button>
        : <Button asChild variant="outline" className={size}><Link href={`/leads/${l.id}#refer`} title="Refer"><Send /><span className={text}>Refer</span></Link></Button>}
      <Button variant="outline" className={size} disabled title="Follow-up lists are not built yet"><ListPlus /><span className={text}>Follow-up</span></Button>
    </div>
  );
}

export function LeadGrid({ leads, now }: { leads: Lead[]; now: number }) {
  return (
    <ul className="grid gap-3 xl:grid-cols-2">
      {leads.map((l) => (
        <li key={l.id} className="min-w-0">
          <Card size="sm" className="h-full">
            <CardContent className="flex h-full flex-col gap-3">
              <Link href={`/leads/${l.id}`} className="flex flex-col gap-1.5 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                <span className="flex items-baseline justify-between gap-3"><span className="truncate text-base font-medium">{l.name}</span><Age l={l} now={now} /></span>
                <span className="text-muted-foreground">{type(l)} · {place(l)}</span>
                {l.otherPartyType === "company" && <span className="truncate text-muted-foreground">Against a company{l.otherPartyCompany ? `: ${l.otherPartyCompany}` : ""}</span>}
                <span className="text-muted-foreground"><span className="font-mono">{l.phone}</span> · {l.language.toUpperCase()}</span>
                <span className="flex flex-wrap gap-1.5"><StatusBadge status={l.status} /><Flags l={l} /><ValueBadge l={l} /></span>
                <Sla id={l.id} now={now} />
              </Link>
              <div className="mt-auto border-t pt-3"><Actions l={l} /></div>
            </CardContent>
          </Card>
        </li>
      ))}
    </ul>
  );
}

export function LeadTable({ leads, now }: { leads: Lead[]; now: number }) {
  return (
    <div className="overflow-hidden rounded-xl ring-1 ring-foreground/10">
      <Table>
        <TableHeader><TableRow>{["Name", "Received", "Accident", "Phone", "Lang", "Status", "Actions"].map((h) => <TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
        <TableBody>
          {leads.map((l) => (
            <TableRow key={l.id}>
              <TableCell><Link href={`/leads/${l.id}`} className="font-medium underline-offset-4 hover:underline max-md:flex max-md:min-h-11 max-md:items-center">{l.name}</Link></TableCell>
              <TableCell><Age l={l} now={now} /></TableCell>
              <TableCell>{type(l)}<div className="text-xs text-muted-foreground">{place(l)}</div></TableCell>
              <TableCell className="font-mono">{l.phone}</TableCell>
              <TableCell>{l.language.toUpperCase()}</TableCell>
              <TableCell><div className="flex flex-wrap gap-1.5"><StatusBadge status={l.status} /><Flags l={l} /><ValueBadge l={l} /></div><Sla id={l.id} now={now} /></TableCell>
              <TableCell><Actions l={l} compact /></TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
