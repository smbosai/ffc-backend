"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { ActivityItem } from "@/lib/activity";
import { api } from "@/lib/client";

const FIRST = 10;

/** Who changed what, newest first. Admins only: anyone else gets `fallback` (the server decides). */
export function ActivityCard({ of, id, fallback = null }: { of: "lead" | "firm"; id: string; fallback?: React.ReactNode }) {
  const [items, setItems] = useState<ActivityItem[] | null>(null);
  const [denied, setDenied] = useState(false);
  const [all, setAll] = useState(false);
  useEffect(() => {
    void api<{ items?: ActivityItem[] }>(`/api/v1/activity?${of}=${encodeURIComponent(id)}`).then(({ status, data }) => (status === 200 ? setItems(data.items ?? []) : setDenied(true)));
  }, [of, id]);
  if (denied) return fallback;
  if (!items) return null;
  return (
    <Card size="sm"><CardContent className="flex flex-col gap-2">
      <h2 className="font-semibold">Activity</h2>
      {!items.length && <p className="text-muted-foreground">Nothing recorded yet.</p>}
      <ul className="flex flex-col divide-y">
        {items.slice(0, all ? undefined : FIRST).map((x) => (
          <li key={x.id} className="flex flex-col py-2 text-sm break-words">
            <span className="font-medium">{x.title}</span>
            {x.change && <span>{x.change}</span>}
            <span className="text-xs text-muted-foreground">{[new Date(x.at).toLocaleString(), x.who, of === "lead" ? x.firm : ""].filter(Boolean).join(" · ")}</span>
            {of === "firm" && x.leadId && <Link href={`/leads/${x.leadId}`} className="flex min-h-11 items-center self-start text-xs underline">Lead {x.leadId.slice(0, 8)}</Link>}
          </li>
        ))}
      </ul>
      {!all && items.length > FIRST && <Button variant="outline" className="min-h-11 self-start" onClick={() => setAll(true)}>Show all {items.length}</Button>}
    </CardContent></Card>
  );
}
