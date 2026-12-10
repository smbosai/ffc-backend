"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client";
import { computeFlags } from "@/lib/qualifier/rules";
import type { AiSuggestion, Lead } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

const LABEL: Record<string, string> = { accidentType: "Accident type", accidentDate: "Accident date", state: "State", city: "City", injured: "Injured", treatment: "Got treatment", fault: "At fault", represented: "Already has a lawyer", policeReport: "Police report", language: "Language", bestTime: "Best time to call" };
const SKIP = new Set(["language"]);

/** Staff-only. Flags from the internal rules step (never shown to the claimant) + AI suggestions awaiting review. Nothing is applied until staff accept. */
export function AiReviewCard({ lead, onChanged }: { lead: Lead; onChanged: () => void }) {
  const [items, setItems] = useState<AiSuggestion[]>([]);
  const [edits, setEdits] = useState<Record<string, Record<string, string>>>({});
  const [off, setOff] = useState<Record<string, Record<string, boolean>>>({});
  const [msg, setMsg] = useState("");
  const load = useCallback(async () => {
    const { status, data } = await api<{ suggestions: AiSuggestion[] }>(`/api/v1/leads/${lead.id}/suggestions`);
    if (status === 200) setItems(data.suggestions);
  }, [lead.id]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- data fetch on mount, same pattern as the other screens
  useEffect(() => { void load(); }, [load]);
  const flags = computeFlags(lead);
  const pending = items.filter((s) => s.status === "pending");

  async function decide(s: AiSuggestion, decision: "accept" | "reject") {
    setMsg("Saving…");
    const fields = decision === "accept"
      ? Object.fromEntries(Object.entries({ ...s.fields, ...(edits[s.id] ?? {}) }).filter(([k]) => !(off[s.id] ?? {})[k] && !SKIP.has(k)))
      : undefined;
    const { status, data } = await api<{ kept?: string[] }>(`/api/v1/leads/${lead.id}/suggestions/${s.id}`, { method: "POST", body: JSON.stringify({ decision, fields }) });
    const kept = data?.kept?.includes("represented") ? " “Already has a lawyer” stayed yes: change it on the lead itself if that is wrong." : "";
    setMsg(status === 200 ? (decision === "accept" ? "Applied." + kept : "Rejected.") : "Could not save (check the values).");
    if (status === 200) { await load(); onChanged(); }
  }

  if (!flags.length && !items.length) return null;
  return (
    <section aria-label="AI review">
      <Card size="sm"><CardContent>
      <h2 className="font-semibold">Review queue</h2>
      {flags.length > 0 && (
        <ul className="my-2 flex flex-col gap-1">
          {flags.map((f) => (
            <li key={f.code} className={`rounded-lg p-2 text-sm ${f.level === "urgent" ? "bg-red-50 text-red-900" : f.level === "warn" ? "bg-amber-50 text-amber-900" : "bg-slate-50 text-slate-700"}`}>
              <strong>{f.level === "urgent" ? "Urgent" : f.level === "warn" ? "Check" : "Note"}:</strong> {f.text}
            </li>
          ))}
          <li className="text-xs text-slate-500">Internal flags from a draft rules table. Staff only; counsel to verify before relying on them.</li>
        </ul>
      )}
      {pending.map((s) => (
        <div key={s.id} className="mt-2 rounded-lg border border-slate-200 p-2">
          <p className="text-sm font-medium">AI suggestion <span className="text-xs font-normal text-slate-500">({s.source}, {new Date(s.createdAt).toLocaleString()}). Nothing is applied until you accept.</span></p>
          <ul className="my-2 flex flex-col gap-2">
            {Object.entries(s.fields).filter(([k]) => !SKIP.has(k)).map(([k, v]) => {
              const cur = String((lead as unknown as Record<string, string>)[k] ?? "");
              return (
                <li key={k} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" aria-label={`Apply ${LABEL[k] ?? k}`} checked={!(off[s.id] ?? {})[k]} onChange={(e) => setOff((o) => ({ ...o, [s.id]: { ...(o[s.id] ?? {}), [k]: !e.target.checked } }))} />
                  <span className="w-32 shrink-0 text-slate-500">{LABEL[k] ?? k}</span>
                  <Input aria-label={`Edit ${LABEL[k] ?? k}`} className="min-h-11 flex-1 text-base" value={(edits[s.id] ?? {})[k] ?? String(v)} onChange={(e) => setEdits((o) => ({ ...o, [s.id]: { ...(o[s.id] ?? {}), [k]: e.target.value } }))} />
                  {cur && cur !== String(v) && <span className="text-xs text-amber-700">now: {cur}</span>}
                </li>
              );
            })}
          </ul>
          {Object.keys(s.unmapped).length > 0 && (
            <p className="mb-2 text-xs text-slate-600">Heard, but no field yet: {Object.entries(s.unmapped).map(([k, v]) => `${k}: ${v}`).join("; ")}</p>
          )}
          <details className="mb-2 text-xs text-slate-600"><summary>Transcript (redacted, sensitive)</summary>
            <ul className="mt-1 flex flex-col gap-1">{s.transcript.map((t, i) => <li key={i}><strong>{t.role === "ai" ? "Assistant" : "Lead"}:</strong> {t.text}</li>)}</ul></details>
          <div className="flex gap-2">
            <Button onClick={() => decide(s, "accept")} className="min-h-11 px-4">Accept selected</Button>
            <Button variant="outline" onClick={() => decide(s, "reject")} className="min-h-11">Reject</Button>
          </div>
        </div>
      ))}
      {items.some((s) => s.status !== "pending") && <p className="mt-2 text-xs text-slate-500">{items.filter((s) => s.status !== "pending").length} earlier suggestion(s) reviewed.</p>}
      {msg && <p role="status" className="mt-2 text-sm text-slate-600">{msg}</p>}
    </CardContent></Card>
    </section>
  );
}
