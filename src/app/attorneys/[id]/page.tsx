"use client";
import { LicenceCard } from "@/components/LicenceCard";
import Link from "next/link";
import { use, useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ActivityCard } from "@/components/ActivityCard";
import { FirmRouting } from "@/components/FirmRouting";
import { FirmSignIns } from "@/components/FirmSignIns";
import { CoverageCard } from "@/components/CoverageCard";
import { TermsCard } from "@/components/TermsCard";
import { ReceivingBadge, ReceivingSwitch } from "@/components/ReceivingSwitch";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { api, clearToken, getToken } from "@/lib/client";
import { PAUSE_REASONS, type Pause } from "@/lib/receiving";
import type { Attorney } from "@/lib/types";

export default function Firm({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const [a, setA] = useState<Attorney | null>(null);
  const [pause, setPause] = useState<Pause | null>(null);
  const [admin, setAdmin] = useState(false);
  const [missing, setMissing] = useState(false);
  const [saves, setSaves] = useState(0); // refreshes the activity list after a change made in another card

  const load = useCallback(async () => {
    const { status, data } = await api<{ attorneys: Attorney[]; paused?: Record<string, Pause> }>("/api/v1/attorneys");
    if (status === 401) { clearToken(); router.replace("/sign-in"); return; }
    const found = data.attorneys?.find((x) => x.id === id) ?? null;
    setA(found); setMissing(!found); setPause(data.paused?.[id] ?? null);
    setAdmin((await api<{ role?: string }>("/api/v1/me")).data.role === "admin");
  }, [id, router]);
  useEffect(() => {
    if (!getToken()) { router.replace("/sign-in"); return; }
    void load(); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount; state is set after the await
  }, [load, router]);

  if (missing) return <main className="p-6">Firm not found. <Link href="/attorneys" className="underline">Back</Link></main>;
  if (!a) return <main className="p-6 text-sm text-muted-foreground">Loading…</main>;
  const send = async (url: string, method: string, body: object) => { await api(url, { method, body: JSON.stringify(body) }); await load(); };

  return (
    <div className="flex flex-1 flex-col">
      <header className="pt-safe sticky top-0 z-10 border-b bg-background">
        <div className="flex min-h-14 items-center gap-2 px-2">
          <Link href="/attorneys" className="flex min-h-11 min-w-11 items-center justify-center text-xl" aria-label="Back">←</Link>
          <h1 className="truncate text-lg font-bold">{a.firm}</h1>
        </div>
      </header>
      <main className="pb-safe flex max-w-2xl flex-col gap-3 p-3 pb-8">
        <Card size="sm"><CardContent className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">Lead assignment</h2><ReceivingBadge on={a.active && !pause} /></div>
          {a.active ? <ReceivingSwitch on={!pause} firm={a.firm} locked={!admin} onChange={(b) => send(`/api/v1/attorneys/${a.id}/receiving`, "POST", b)} />
            : <p className="text-muted-foreground">The firm&apos;s account is off, so it receives nothing.</p>}
          {pause && <p className="text-muted-foreground">Paused by {pause.by === "ffc" ? "FFC" : "the firm"}: {PAUSE_REASONS[pause.reason]}{pause.note ? `, ${pause.note}` : ""}{pause.resumeOn ? `. Resumes ${pause.resumeOn}.` : "."}</p>}
        </CardContent></Card>
        <CoverageCard key={`${a.states}|${a.accidentTypes}|${a.languages}`} firm={a} canEdit={admin} onSave={async (patch) => {
          const r = await api(`/api/v1/attorneys/${a.id}`, { method: "PATCH", body: JSON.stringify(patch) });
          await load();
          return r.status === 200;
        }} />
        <LicenceCard key={`licences|${a.states}`} firmId={a.id} states={a.states} canEdit={admin} onSaved={() => setSaves((x) => x + 1)} />
        {admin && <FirmRouting key={`${a.active}|${pause?.at ?? ""}`} firmId={a.id} onSaved={() => setSaves((x) => x + 1)} />}
        {admin && <FirmSignIns firmId={a.id} />}
        {admin && <TermsCard firmId={a.id} />}
        {admin && <ActivityCard key={JSON.stringify([a, pause, saves])} of="firm" id={a.id} />}
        <Card size="sm"><CardContent className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">Account</h2><Badge variant="secondary">{a.active ? "On" : "Off"}</Badge></div>
          <p className="text-muted-foreground">{[a.contactName, a.phone, a.email].filter(Boolean).join(" · ") || "No contact details."}</p>
          <p className="text-muted-foreground">Turning the account off signs out everyone at the firm and cancels unused invites. To only stop new leads, use the switch above.</p>
          {admin && <Button variant="outline" className="min-h-11 self-start" onClick={() => void send(`/api/v1/attorneys/${a.id}`, "PATCH", { active: !a.active })}>{a.active ? "Turn account off" : "Turn account on"}</Button>}
        </CardContent></Card>
      </main>
    </div>
  );
}
