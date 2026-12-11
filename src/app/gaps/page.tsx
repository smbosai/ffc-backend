"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { api, clearToken, getToken } from "@/lib/client";
import type { Gap } from "@/lib/routing/gaps";
import { BLOCKER_LABEL } from "@/lib/routing/router-labels";

type Report = { groups: Gap[]; unknown: number; days: number; csv: string };

export default function Gaps() {
  const router = useRouter();
  const [d, setD] = useState<Report | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!getToken()) { router.replace("/sign-in"); return; }
    void api<Report>("/api/v1/gaps").then(({ status, data }) => {
      if (status === 401) { clearToken(); router.replace("/sign-in"); }
      else if (status === 200) setD(data);
      else setError(status === 403 ? "Only an admin can see this." : "This is not available here yet.");
    });
  }, [router]);

  function download() {
    const url = URL.createObjectURL(new Blob([d!.csv], { type: "text/csv;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `coverage-gaps-${new Date().toISOString().slice(0, 10)}.csv` });
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="flex flex-1 flex-col">
      <header className="pt-safe sticky top-0 z-10 border-b bg-background">
        <div className="flex min-h-14 items-center gap-2 px-2">
          <Link href="/" className="flex min-h-11 min-w-11 items-center justify-center text-xl" aria-label="Back">←</Link>
          <h1 className="mr-auto truncate text-lg font-bold">Coverage gaps</h1>
          {d && d.groups.length > 0 && <Button variant="outline" className="min-h-11" onClick={download}>Export CSV</Button>}
        </div>
      </header>
      <main className="pb-safe flex max-w-2xl flex-col gap-3 p-3 pb-8">
        {error && <p role="alert">{error}</p>}
        {d && <>
          <p className="text-sm text-muted-foreground">Leads from the last {d.days} days that no firm could take, judged against firms as they are now (business hours: when the lead came in).
            {d.unknown > 0 && ` ${d.unknown} more have no state or accident type yet.`}</p>
          {!d.groups.length && <p>No gaps: every open lead has a firm that could take it.</p>}
          {d.groups.map((g) => (
            <Card key={`${g.state}|${g.practice}|${g.language}`} size="sm"><CardContent className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold">{g.state} · {g.practiceName} · {g.language === "es" ? "Spanish" : "English"}</h2>
                <Badge variant="secondary">{g.total} {g.total === 1 ? "lead" : "leads"}</Badge>
              </div>
              <p className="text-sm">Last 30 days: <b>{g.last30}</b>. The 30 days before: {g.previous30}. {g.last30 > g.previous30 ? "Rising." : g.last30 < g.previous30 ? "Falling." : "Level."}</p>
              <p className="text-sm text-muted-foreground">Value (internal): High {g.tiers.high} · Medium {g.tiers.medium} · Low {g.tiers.low}{g.tiers.none ? ` · No tier ${g.tiers.none}` : ""}</p>
              {g.turnedDown > 0 && <p className="text-sm font-medium text-red-800">Turned down by all: {g.turnedDown} (every firm that got {g.turnedDown === 1 ? "it" : "them"} declined or let {g.turnedDown === 1 ? "it" : "them"} expire)</p>}
              {g.nearMisses.length > 0 && (
                <div className="rounded-lg bg-amber-100 p-2 text-sm text-amber-900">
                  <p className="font-medium">Near misses (one thing in the way)</p>
                  <ul>{g.nearMisses.map((m) => <li key={m.attorneyId + m.blocker}><Link href={`/attorneys/${m.attorneyId}`} className="flex min-h-11 flex-col justify-center"><span className="underline">{m.firm}</span><span>{BLOCKER_LABEL[m.blocker]} ({m.leads} {m.leads === 1 ? "lead" : "leads"})</span></Link></li>)}</ul>
                </div>
              )}
              <details>
                <summary className="min-h-11 cursor-pointer py-2 text-sm underline">Show the leads</summary>
                <ul className="text-sm">{g.leads.map((l) => <li key={l.id}><Link href={`/leads/${l.id}`} className="flex min-h-11 items-center gap-2 underline">Lead {l.id.slice(0, 8)} · {new Date(l.createdAt).toLocaleDateString()}</Link></li>)}</ul>
              </details>
            </CardContent></Card>
          ))}
        </>}
      </main>
    </div>
  );
}
