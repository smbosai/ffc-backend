"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/client";
import type { SourceRow } from "@/lib/reports/sources";
import type { CostRow, Spend } from "@/lib/reports/spend";
import { AdCosts } from "./AdCosts";

type Data = { money: boolean; tables: Record<string, SourceRow[]>; costs?: CostRow[]; spend?: Spend[]; billing?: boolean; calls: { channel: string; calls: number; matched: number }[] };

const CALL_LABEL: Record<string, string> = { lsa: "Local Services (LSA)", google_ads: "Google Ads", meta: "Meta", organic: "Organic search", gbp: "Google Business Profile", other: "Other" };

export default function Page() {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => api<Data>("/api/v1/reports/sources").then((r) => (r.status === 200 ? setData(r.data) : setFailed(true))), []);
  useEffect(() => { void load(); }, [load]);
  return (
    <main className="pb-safe pt-safe mx-auto flex w-full max-w-2xl flex-col gap-3 p-3">
      <Link href="/" className="flex min-h-11 items-center text-sm underline">← Leads</Link>
      <h1 className="text-lg font-bold">Lead sources</h1>
      <p className="text-sm text-muted-foreground">One row per person, counted where they first arrived. {data?.money && "Billed is fees charged to firms less credits, not money received."}</p>
      {failed && <p className="text-sm">Could not load the report. Sign in again.</p>}
      {data?.costs && <AdCosts costs={data.costs} billing={data.billing ?? true} spend={data.spend ?? []} onChange={() => void load()} />}
      {data && data.calls.length > 0 && (
        <section>
          <h2 className="font-semibold">Tracked calls</h2>
          <ul className="text-sm">{data.calls.map((c) => <li key={c.channel} className="flex justify-between gap-2 border-b py-2"><span>{CALL_LABEL[c.channel]}</span><span className="tabular-nums">{c.calls} calls · {c.matched} matched to a lead</span></li>)}</ul>
          <Link href="/calls" className="flex min-h-11 items-center text-sm underline">Calls without a lead</Link>
        </section>
      )}
      {data && Object.entries(data.tables).map(([name, rows]) => (
        <section key={name}>
          <h2 className="font-semibold">{name}</h2>
          <Table>
            <TableHeader><TableRow>{[name, "Leads", "Qualified", "Acknowledged", "Signed", ...(data.money ? ["Billed"] : [])].map((h) => <TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
            <TableBody>{rows.map((r) => (
              <TableRow key={r.key}><TableCell className="break-all">{r.key}</TableCell><TableCell>{r.leads}</TableCell><TableCell>{r.qualified}</TableCell><TableCell>{r.acknowledged}</TableCell><TableCell>{r.signed}</TableCell>
                {r.revenueCents !== null && <TableCell>${(r.revenueCents / 100).toLocaleString("en-US", { minimumFractionDigits: r.revenueCents % 100 ? 2 : 0, maximumFractionDigits: 2 })}</TableCell>}</TableRow>
            ))}</TableBody>
          </Table>
        </section>
      ))}
    </main>
  );
}
