"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client";
import { STATUS_LABEL, type LeadStatus } from "@/lib/types";

type Row = { id: string; name: string; createdAt: string; status: LeadStatus; channel: string; first: boolean; firms: string[] };
type Data = { linked: Row[]; candidates: Row[] };

export function DuplicateCard({ leadId, onChanged }: { leadId: string; onChanged: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    const r = await api<Data>(`/api/v1/leads/${leadId}/duplicates`);
    if (r.status === 200) setData(r.data);
  }, [leadId]);
  useEffect(() => { void load(); }, [load]); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount
  if (!data || (!data.linked.length && !data.candidates.length)) return null;

  const change = async (body: Record<string, string>) => {
    const r = await api(`/api/v1/leads/${leadId}/duplicates`, { method: "POST", body: JSON.stringify(body) });
    setFailed(r.status !== 200);
    await load();
    onChanged();
  };
  const line = (x: Row) => (
    <Link href={`/leads/${x.id}`} className="flex min-h-11 min-w-0 flex-1 flex-col justify-center text-sm underline-offset-4 hover:underline">
      <span className="truncate">{x.name} · {new Date(x.createdAt).toLocaleDateString()} · {x.channel}{x.first ? " · first request" : ""}</span>
      <span className="text-slate-500">{STATUS_LABEL[x.status]}{x.firms.length ? ` · with ${x.firms.join(", ")}` : ""}</span>
    </Link>
  );
  return (
    <section className="rounded-xl bg-white p-3 shadow-sm">
      <h2 className="mb-1 font-semibold">Same person</h2>
      {data.linked.length > 0 && (
        <>
          <p className="text-sm text-slate-600">One case: it goes to one firm and is billed once.</p>
          {data.linked.map((x) => <div key={x.id} className="flex items-center gap-2">{line(x)}</div>)}
          <Button variant="outline" className="mt-2 h-11" onClick={() => void change({ action: "unmerge" })}>This one is a different person</Button>
        </>
      )}
      {data.candidates.map((x) => (
        <div key={x.id} className="flex items-center gap-2">{line(x)}<Button variant="outline" className="h-11" onClick={() => void change({ action: "merge", otherId: x.id })}>Merge</Button></div>
      ))}
      {failed && <p className="text-sm text-red-700">That change was not saved.</p>}
    </section>
  );
}
