"use client";
import { useCallback, useEffect, useState } from "react";
import { ScheduleCard } from "@/components/ScheduleCard";
import { Card, CardContent } from "@/components/ui/card";
import { api } from "@/lib/client";
import type { firmCard } from "@/lib/routing/firm-card";
import { MIN_OFFERS, SCORE_DAYS } from "@/lib/routing/score";

type Data = Awaited<ReturnType<typeof firmCard>>;
const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);

/** Admin: the firm's score card and its hours and caps. */
export function FirmRouting({ firmId, onSaved }: { firmId: string; onSaved: () => unknown }) {
  const [d, setD] = useState<Data | null>(null);
  const load = useCallback(async () => {
    const r = await api<Data>(`/api/v1/attorneys/${firmId}/schedule`);
    if (r.status === 200) setD(r.data);
  }, [firmId]);
  useEffect(() => { void load(); }, [load]); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount; state is set after the await
  if (!d) return null;
  const { score, schedule } = d;
  const stats = [
    ["Acknowledged", pct(score.ackRate)],
    ["Median time to acknowledge", score.medianAckMin === null ? "—" : `${Math.round(score.medianAckMin)} min`],
    [score.signedUsed ? "Signed" : "Signed (not used in routing)", pct(score.signedRate)],
    ["Leads this month", `${d.month}${schedule.monthlyCap ? ` of ${schedule.monthlyCap}` : " (no cap)"}`],
  ];
  return (
    <>
      <Card size="sm"><CardContent className="flex flex-col gap-2">
        <h2 className="font-semibold">Score card</h2>
        <dl className="grid grid-cols-2 gap-2">{stats.map(([k, v]) => <div key={k} className="rounded-lg bg-muted p-2"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="text-lg font-semibold">{v}</dd></div>)}</dl>
        <p className="text-muted-foreground">Routing weight {score.weight.toFixed(2)}{score.enoughData ? "" : ` (neutral: fewer than ${MIN_OFFERS} offers)`}. Offers in the last {SCORE_DAYS} days: {score.offered}.
          {d.lastAssignedAt ? ` Last assigned ${new Date(d.lastAssignedAt).toLocaleString()}.` : " Nothing assigned automatically since the server started."}</p>
        <p className={d.skippedBecause.length ? "rounded-lg bg-amber-100 p-2 text-amber-900" : "text-muted-foreground"}>
          {d.skippedBecause.length ? `Skipped by the router right now: ${d.skippedBecause.join(", ")}.` : "The router can give this firm a lead right now."}</p>
        {d.noLicenseStates.length > 0 && <p className="rounded-lg bg-amber-100 p-2 text-amber-900">No license: {d.noLicenseStates.join(", ")}. No leads from {d.noLicenseStates.length === 1 ? "that state" : "those states"}.</p>}
      </CardContent></Card>
      <ScheduleCard key={JSON.stringify(schedule)} schedule={schedule} caps onSave={async (next) => {
        const r = await api<{ error?: string }>(`/api/v1/attorneys/${firmId}/schedule`, { method: "POST", body: JSON.stringify(next) });
        if (r.status !== 200) return r.data.error ?? "error";
        await load(); onSaved();
        return null;
      }} />
    </>
  );
}
