"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { api } from "@/lib/client";
import type { WarmCall } from "@/lib/routing/warm-calls";

export function WarmCalls() {
  const [items, setItems] = useState<WarmCall[] | null>(null);
  const load = useCallback(async () => {
    const r = await api<{ items?: WarmCall[] }>("/api/v1/warm-calls");
    if (r.status === 200) setItems(r.data.items ?? []);
  }, []);
  useEffect(() => { void load(); }, [load]); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount; state is set after the await
  if (!items) return null;
  return (
    <Card size="sm"><CardContent className="flex flex-col gap-2">
      <h2 className="font-semibold">Warm calls</h2>
      <p className="text-sm text-muted-foreground">{items.length ? "These people are waiting for a firm to open. Call them now. Marking a call done keeps the automatic assignment; adding a note or changing the lead hands it to you instead." : "Nobody is waiting for a firm to open."}</p>
      <ul className="flex flex-col divide-y">{items.map((x) => (
        <li key={x.leadId} className="flex flex-col gap-2 py-3">
          <div><Link href={`/leads/${x.leadId}`} className="flex min-h-11 items-center font-medium underline-offset-2 hover:underline">{x.name} · {x.language.toUpperCase()}</Link>
            <p className="text-xs text-muted-foreground">Assigned automatically {new Date(x.opensAt).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}</p></div>
          <blockquote lang={x.language} className="rounded-lg bg-muted p-2 text-sm">{x.script}</blockquote>
          <div className="flex gap-2">
            <Button asChild className="min-h-11"><a href={`tel:${x.phone.replace(/[^\d+]/g, "")}`}>Call {x.phone}</a></Button>
            <Button variant="outline" className="min-h-11" onClick={async () => { await api(`/api/v1/leads/${x.leadId}/warm-call`, { method: "POST" }); await load(); }}>Mark done</Button>
          </div>
        </li>))}</ul>
    </CardContent></Card>
  );
}
