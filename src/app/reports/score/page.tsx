"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/client";
import type { Band } from "@/lib/value/calibration";

export default function Page() {
  const [data, setData] = useState<{ version: string; bands: Band[] } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void api<{ version: string; bands: Band[] }>("/api/v1/reports/score").then((r) => (r.status === 200 ? setData(r.data) : setFailed(true)));
  }, []);
  return (
    <main className="pb-safe pt-safe mx-auto flex w-full max-w-2xl flex-col gap-3 p-3">
      <Link href="/" className="flex min-h-11 items-center text-sm underline">← Leads</Link>
      <h1 className="text-lg font-bold">Score check</h1>
      <p className="text-sm text-muted-foreground">Of the leads sent to a firm, how many were signed in each score band. Internal only. Scores are recalculated from each lead as it is today.</p>
      {failed && <p className="text-sm">Could not load the report. Sign in again.</p>}
      {data && (
        <>
          <Table>
            <TableHeader><TableRow>{["Score", "Sent", "Signed", "Not signed", "Open", "Signed rate", "Said own fault (observed, not weighted)"].map((h) => <TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
            <TableBody>{data.bands.map((b) => (
              <TableRow key={b.band}><TableCell>{b.band}</TableCell><TableCell>{b.leads}</TableCell><TableCell>{b.signed}</TableCell><TableCell>{b.notSigned}</TableCell><TableCell>{b.open}</TableCell>
                <TableCell>{b.signedRate === null ? "no outcomes yet" : `${b.signedRate}%`}</TableCell>
                <TableCell>{b.ownFault.leads ? `${b.ownFault.leads}: ${b.ownFault.signed} signed, ${b.ownFault.notSigned} not` : "none"}</TableCell></TableRow>
            ))}</TableBody>
          </Table>
          <p className="text-xs text-muted-foreground">{data.version}</p>
        </>
      )}
    </main>
  );
}
