"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/client";
import type { SourceRow } from "@/lib/reports/sources";

type Data = { money: boolean; tables: Record<string, SourceRow[]> };

export default function Page() {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void api<Data>("/api/v1/reports/sources").then((r) => (r.status === 200 ? setData(r.data) : setFailed(true)));
  }, []);
  return (
    <main className="pb-safe pt-safe mx-auto flex w-full max-w-2xl flex-col gap-3 p-3">
      <Link href="/" className="flex min-h-11 items-center text-sm underline">← Leads</Link>
      <h1 className="text-lg font-bold">Lead sources</h1>
      <p className="text-sm text-muted-foreground">One row per person, counted where they first arrived. {data?.money && "Billed is fees charged to firms less credits, not money received."}</p>
      {failed && <p className="text-sm">Could not load the report. Sign in again.</p>}
      {data && Object.entries(data.tables).map(([name, rows]) => (
        <section key={name}>
          <h2 className="font-semibold">{name}</h2>
          <Table>
            <TableHeader><TableRow>{[name, "Leads", "Qualified", "Acknowledged", "Signed", ...(data.money ? ["Billed"] : [])].map((h) => <TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
            <TableBody>{rows.map((r) => (
              <TableRow key={r.key}><TableCell className="break-all">{r.key}</TableCell><TableCell>{r.leads}</TableCell><TableCell>{r.qualified}</TableCell><TableCell>{r.acknowledged}</TableCell><TableCell>{r.signed}</TableCell>
                {r.revenueCents !== null && <TableCell>${(r.revenueCents / 100).toLocaleString()}</TableCell>}</TableRow>
            ))}</TableBody>
          </Table>
        </section>
      ))}
    </main>
  );
}
