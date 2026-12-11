"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client";
import { MERGE_REASONS, NAME_DIFFERS_REASONS, STATUS_LABEL, UNMERGE_REASONS, type LeadStatus } from "@/lib/types";

type Row = { id: string; name: string; createdAt: string; status: LeadStatus; channel: string; first: boolean; firms: string[] };
type Data = { linked: Row[]; candidates: Row[]; related: Row[] };
const WHY: Record<string, string> = {
  both_referred: "Both are with a firm. Withdraw one referral first.",
  not_same_person: "The names differ, so these are related leads, not one person.",
  forbidden: "Only an admin can merge or separate leads.",
};

export function DuplicateCard({ leadId, onChanged }: { leadId: string; onChanged: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState("");
  const load = useCallback(async () => {
    const r = await api<Data>(`/api/v1/leads/${leadId}/duplicates`);
    if (r.status === 200) setData(r.data);
  }, [leadId]);
  useEffect(() => { void load(); }, [load]); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount
  if (!data || (!data.linked.length && !data.candidates.length && !data.related.length)) return null;

  const change = async (body: Record<string, string | boolean>) => {
    const r = await api<{ error?: string }>(`/api/v1/leads/${leadId}/duplicates`, { method: "POST", body: JSON.stringify(body) });
    setFailed(r.status === 200 ? "" : WHY[r.status === 403 ? "forbidden" : r.data.error ?? ""] ?? "That change was not saved.");
    await load();
    onChanged();
  };
  const line = (x: Row) => (
    <Link href={`/leads/${x.id}`} className="flex min-h-11 min-w-0 flex-1 flex-col justify-center text-sm underline-offset-4 hover:underline">
      <span className="truncate">{x.name} · {new Date(x.createdAt).toLocaleDateString()} · {x.channel}{x.first ? " · first request" : ""}</span>
      <span className="text-slate-500">{STATUS_LABEL[x.status]}{x.firms.length ? ` · with ${x.firms.join(", ")}` : ""}</span>
    </Link>
  );
  // Choosing the reason is the confirmation.
  const choose = (label: string, reasons: Record<string, string>, body: Record<string, string | boolean>) => (
    <select aria-label={label} value="" onChange={(e) => void change({ ...body, reason: e.target.value })} className="min-h-11 rounded-lg border border-slate-300 bg-white px-2 text-sm">
      <option value="" disabled>{label}</option>
      {Object.entries(reasons).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
    </select>
  );
  return (
    <section id="same-person" className="rounded-xl bg-white p-3 shadow-sm">
      <h2 className="mb-1 font-semibold">Same person</h2>
      {data.linked.length > 0 && (
        <>
          <p className="text-sm text-slate-600">One case: it goes to one firm and is billed once.</p>
          {data.linked.map((x) => <div key={x.id} className="flex items-center gap-2">{line(x)}</div>)}
          <div className="mt-2">{choose("Separate this one (admin)…", UNMERGE_REASONS, { action: "unmerge" })}</div>
        </>
      )}
      {data.candidates.map((x) => (
        <div key={x.id} className="flex items-center gap-2">{line(x)}{choose("Merge (admin)…", MERGE_REASONS, { action: "merge", otherId: x.id })}</div>
      ))}
      {data.related.length > 0 && <p className="mt-2 rounded-lg bg-amber-100 p-2 text-sm font-semibold text-amber-900">Related lead: check if same person before another referral. Same phone or email, another name.</p>}
      {data.related.map((x) => <div key={x.id} className="flex flex-wrap items-center gap-2">{line(x)}{choose("Same person (name differs, admin)…", NAME_DIFFERS_REASONS, { action: "merge", otherId: x.id, nameDiffers: true })}</div>)}
      {failed && <p role="alert" className="text-sm text-red-700">{failed}</p>}
    </section>
  );
}
