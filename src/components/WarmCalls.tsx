"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { CallOutcomes } from "@/components/CallOutcomes";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { api } from "@/lib/client";
import { CANCEL_REASONS } from "@/lib/routing/router-labels";
import type { WarmCall } from "@/lib/routing/warm-calls";

export function WarmCalls() {
  const [items, setItems] = useState<WarmCall[] | null>(null);
  const load = useCallback(async () => {
    const r = await api<{ items?: WarmCall[] }>("/api/v1/warm-calls");
    if (r.status === 200) setItems(r.data.items ?? []);
  }, []);
  useEffect(() => { void load(); }, [load]); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount; state is set after the await
  const [cancelling, setCancelling] = useState<{ leadId: string; reason: string } | null>(null);
  async function cancel() {
    await api(`/api/v1/leads/${cancelling!.leadId}/cancel-auto-assign`, { method: "POST", body: JSON.stringify({ reason: cancelling!.reason }) });
    setCancelling(null); await load();
  }
  if (!items) return null;
  return (
    <Card size="sm"><CardContent className="flex flex-col gap-2">
      <h2 className="font-semibold">Warm calls</h2>
      <p className="text-sm text-muted-foreground">{items.length ? "These people are waiting for a firm to open. Call them now. If they say they have a lawyer or ask us to stop, tap that button: a note will not stop anything. Notes, Mark done and marking them Contacted keep the automatic assignment. Sending the lead yourself, closing it, moving it back to New or Cancel auto-assign stops it, so tell the person if you do." : "Nobody is waiting for a firm to open."}</p>
      <ul className="flex flex-col divide-y">{items.map((x) => (
        <li key={x.leadId} className="flex flex-col gap-2 py-3">
          <div><Link href={`/leads/${x.leadId}`} className="flex min-h-11 items-center font-medium underline-offset-2 hover:underline">{x.name} · {x.language.toUpperCase()}</Link>
            <p className="text-xs text-muted-foreground">Assigned automatically {new Date(x.opensAt).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}</p></div>
          {x.calledAt ? <p className="text-sm font-medium">Called. Still waiting for the firm to open.</p> : <>
            <blockquote lang={x.language} className="rounded-lg bg-muted p-2 text-sm">{x.script}</blockquote>
            <div className="flex gap-2">
              <Button asChild className="min-h-11"><a href={`tel:${x.phone.replace(/[^\d+]/g, "")}`}>Call {x.phone}</a></Button>
              <Button variant="outline" className="min-h-11" onClick={async () => { await api(`/api/v1/leads/${x.leadId}/warm-call`, { method: "POST" }); await load(); }}>Mark done</Button>
            </div>
          </>}
          <CallOutcomes leadId={x.leadId} status={x.status} onDone={load} />
          {cancelling?.leadId === x.leadId ? (
            <div className="flex flex-wrap items-center gap-2">
              <NativeSelect aria-label="Why cancel" value={cancelling.reason} onChange={(e) => setCancelling({ leadId: x.leadId, reason: e.target.value })} className="[&>select]:min-h-11 [&>select]:text-base">
                <NativeSelectOption value="">Why?</NativeSelectOption>{Object.entries(CANCEL_REASONS).map(([k, v]) => <NativeSelectOption key={k} value={k}>{v}</NativeSelectOption>)}
              </NativeSelect>
              <Button variant="destructive" className="min-h-11" disabled={!cancelling.reason} onClick={() => void cancel()}>Cancel it</Button>
              <Button variant="outline" className="min-h-11" onClick={() => setCancelling(null)}>Keep</Button>
            </div>
          ) : <Button variant="ghost" className="min-h-11 self-start px-0 underline" onClick={() => setCancelling({ leadId: x.leadId, reason: "" })}>Cancel auto-assign</Button>}
        </li>))}</ul>
    </CardContent></Card>
  );
}
