"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/client";
import { MISS_REASONS, type Share, type SpeedReport, type Times } from "@/lib/reports/speed-labels";

type Data = SpeedReport & { days: number; missedTotal: number; autoAssign: boolean };

const span = (s: number) => (s < 1 ? "<1s" : s < 120 ? `${s}s` : s < 7200 ? `${Math.round(s / 60)}m` : s < 172800 ? `${Math.round(s / 3600)}h` : `${Math.round(s / 86400)}d`);
const both = (t: Times | null) => (t ? `${span(t.median)} / ${span(t.p90)}` : "–");
const pct = (s: Share) => (s.of ? `${Math.round((100 * s.hit) / s.of)}%` : "–");
const pill = (on: boolean) => (on ? "default" : "outline") as "default" | "outline";

function Headline({ label, share }: { label: string; share: Share }) {
  return (
    <Card size="sm"><CardContent>
      <p className="text-3xl font-bold tabular-nums">{pct(share)}</p>
      <p className="text-sm">{label}</p>
      <p className="text-xs text-muted-foreground">{share.hit} of {share.of}</p>
    </CardContent></Card>
  );
}

export default function Page() {
  const [days, setDays] = useState(30);
  const [by, setBy] = useState("Day");
  const [fed, setFed] = useState("State");
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void api<Data>(`/api/v1/reports/speed?days=${days}`).then((r) => { if (r.status === 200) setData(r.data); setFailed(r.status !== 200); });
  }, [days]);
  return (
    <main className="pb-safe pt-safe mx-auto flex w-full max-w-3xl flex-col gap-4 p-3">
      <Link href="/" className="flex min-h-11 items-center text-sm underline">← Leads</Link>
      <h1 className="text-lg font-bold">Speed to lead</h1>
      <div className="flex gap-2" role="group" aria-label="Period">{[7, 30, 90].map((d) => <Button key={d} variant={pill(days === d)} aria-pressed={days === d} className="min-h-11" onClick={() => setDays(d)}>{d} days</Button>)}</div>
      {failed && <p role="alert" className="text-sm">Could not load the report. Admins only, and not yet available with a database.</p>}
      {data && <>
        {(!data.autoAssign || data.manual.leads > 0) && (
          <div role="alert" className="rounded-lg bg-amber-100 p-2 text-sm text-amber-900">
            <p className="font-medium">{data.autoAssign ? "Automatic assignment was off for part of this period." : "Automatic assignment is off."}</p>
            <p>{data.manual.leads} {data.manual.leads === 1 ? "request" : "requests"} sent by hand are counted apart, not as 90-second misses. Time to assign: {both(data.manual.toAssign)}. Answered in 15 minutes: {pct(data.manual.within15)}.</p>
          </div>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Headline label="Reached a firm in 90 seconds" share={data.total.within90} />
          <Headline label="Firm answered in 15 minutes" share={data.total.within15} />
        </div>
        <p className="text-sm text-muted-foreground">{data.total.leads} requests, one per person. Left out: {data.excluded.duplicates} repeat requests and {data.excluded.turnedAway} the rules turned away. A decline counts as an answer. Times show median / 90th percentile (9 in 10 were this fast or faster).</p>

        <section>
          <h2 className="font-semibold">Each step</h2>
          <Table>
            <TableHeader><TableRow><TableHead>Step</TableHead><TableHead>This step</TableHead><TableHead>Since submit</TableHead></TableRow></TableHeader>
            <TableBody>{data.stages.map((s) => (
              <TableRow key={s.label}><TableCell className="whitespace-normal">{s.label}<span className="block text-xs text-muted-foreground">{s.sinceSubmit?.n ?? 0} reached</span></TableCell><TableCell>{both(s.step)}</TableCell><TableCell>{both(s.sinceSubmit)}</TableCell></TableRow>
            ))}</TableBody>
          </Table>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="font-semibold">Breakdown</h2>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Break down by">{Object.keys(data.groups).map((k) => <Button key={k} variant={pill(by === k)} aria-pressed={by === k} className="min-h-11" onClick={() => setBy(k)}>{k}</Button>)}</div>
          <Table>
            <TableHeader><TableRow>{[by, by === "Firm" ? "Sent" : "Leads", "≤90s", "≤15m", "To assign", "To answer", "To first update"].map((h) => <TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
            <TableBody>{(data.groups[by] ?? []).map((r) => (
              <TableRow key={r.key}><TableCell className={by === "Day" ? "" : "max-w-32 whitespace-normal"}>{r.key}{r.takenBack?.ffc ? <span className="block text-xs text-muted-foreground">{r.takenBack.ffc} taken back: paused by FFC</span> : null}{r.takenBack?.firm ? <span className="block text-xs text-muted-foreground">{r.takenBack.firm} taken back: firm paused itself</span> : null}</TableCell><TableCell>{r.leads}</TableCell><TableCell>{pct(r.within90)}</TableCell><TableCell>{pct(r.within15)}</TableCell><TableCell>{both(r.toAssign)}</TableCell><TableCell>{both(r.toAck)}</TableCell><TableCell>{both(r.toOutcome)}</TableCell></TableRow>
            ))}</TableBody>
          </Table>
        </section>

        <section>
          <h2 className="font-semibold">Missed 90 seconds ({data.missedTotal})</h2>
          {data.missed.length === 0 && <p className="text-sm text-muted-foreground">None in this period.</p>}
          <ul className="flex flex-col divide-y">{data.missed.map((m) => (
            <li key={m.leadId}><Link href={`/leads/${m.leadId}`} className="flex min-h-11 flex-col py-2 text-sm">
              <span className="font-medium">{MISS_REASONS[m.reason]}</span>
              <span className="text-muted-foreground">{m.type} · {m.state || "state unknown"} · {new Date(m.at).toLocaleString()} · {m.assignedAfter === null ? "not assigned" : `assigned after ${span(m.assignedAfter)}`}</span>
            </Link></li>
          ))}</ul>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="font-semibold">What firms report</h2>
          <p className="text-sm text-muted-foreground">Why cases were not signed, to tune the rules and the marketing.</p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Reports by">{Object.keys(data.feedback).map((k) => <Button key={k} variant={pill(fed === k)} aria-pressed={fed === k} className="min-h-11" onClick={() => setFed(k)}>{k}</Button>)}</div>
          {(data.feedback[fed] ?? []).length === 0 ? <p className="text-sm text-muted-foreground">No signed or not-signed reports yet.</p> : (
            <Table>
              <TableHeader><TableRow><TableHead>{fed}</TableHead><TableHead>Signed</TableHead><TableHead>Not signed</TableHead><TableHead>Reasons</TableHead></TableRow></TableHeader>
              <TableBody>{data.feedback[fed].map((r) => (
                <TableRow key={r.key}><TableCell className="max-w-28 whitespace-normal">{r.key}</TableCell><TableCell>{r.signed}</TableCell><TableCell>{r.notSigned}</TableCell>
                  <TableCell className="min-w-40 whitespace-normal">{r.reasons.map((x) => `${x.label} (${x.n})`).join(", ") || "–"}</TableCell></TableRow>
              ))}</TableBody>
            </Table>
          )}
        </section>
      </>}
    </main>
  );
}
