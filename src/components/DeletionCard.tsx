"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { DELETION_CHANNELS, DELETION_REQUESTERS, DELETION_VERIFICATIONS, type Lead } from "@/lib/types";

const WHY: Record<string, string> = {
  forbidden: "Only an admin can erase a person's details.",
  note_has_details: "Take the name, phone or email out of the note.",
  already: "These details are already erased.",
  no_key: "Not erased: the server is missing its consent key. Tell the administrator.",
  invalid_request: "Choose all three answers.",
};
const field = "min-h-11 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm";

export function DeletionCard({ lead, onChanged }: { lead: Lead; onChanged: () => void }) {
  const [f, setF] = useState({ requestedBy: "", channel: "", verification: "", note: "", neverContact: true });
  const [message, setMessage] = useState("");
  const [admin, setAdmin] = useState(false); // the server refuses anyone else anyway
  useEffect(() => { void api<{ role?: string }>("/api/v1/me").then((r) => setAdmin(r.data.role === "admin")); }, []);
  if (lead.erasure) return (
    <section className="rounded-xl bg-amber-100 p-3 text-sm text-amber-900">
      <h2 className="font-semibold">Details erased on request, {new Date(lead.erasure.at).toLocaleDateString()}</h2>
      <p>Asked by {DELETION_REQUESTERS[lead.erasure.requestedBy]} · {DELETION_CHANNELS[lead.erasure.channel]} · {DELETION_VERIFICATIONS[lead.erasure.verification]}</p>
      {message && <p role="status">{message}</p>}
    </section>
  );
  if (!admin) return null;
  const choose = (key: "requestedBy" | "channel" | "verification", label: string, list: Record<string, string>) => (
    <select aria-label={label} value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} className={field}>
      <option value="" disabled>{label}</option>
      {Object.entries(list).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
    </select>
  );
  const send = async () => {
    if (!window.confirm("Erase this person's details here and on linked requests? This cannot be undone.")) return;
    const r = await api<{ error?: string; toCheck?: string[] }>(`/api/v1/leads/${lead.id}/deletion`, { method: "POST", body: JSON.stringify({ ...f, confirm: true }) });
    if (r.status !== 200) return setMessage(WHY[r.status === 403 ? "forbidden" : r.data.error ?? ""] ?? "Not erased.");
    setMessage(r.data.toCheck?.length ? `Erased. ${r.data.toCheck.length} other request(s) share this phone or email: see the note on each.` : "Erased.");
    onChanged();
  };
  return (
    <details className="rounded-xl bg-white p-3 shadow-sm">
      <summary className="flex min-h-11 cursor-pointer items-center font-semibold">Deletion request (admin)</summary>
      <div className="flex flex-col gap-2">
        {choose("requestedBy", "Who asked", DELETION_REQUESTERS)}
        {choose("channel", "How they asked", DELETION_CHANNELS)}
        {choose("verification", "How identity was checked", DELETION_VERIFICATIONS)}
        <input aria-label="Note" placeholder="Note (no name, phone or email)" maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} className={field} />
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={f.neverContact} onChange={(e) => setF({ ...f, neverContact: e.target.checked })} /> Never contact this number again</label>
        <button type="button" disabled={!f.requestedBy || !f.channel || !f.verification} onClick={() => void send()} className="min-h-11 rounded-lg bg-red-700 px-3 text-sm font-semibold text-white disabled:opacity-40">Erase their details</button>
        {message && <p role="alert" className="text-sm">{message}</p>}
      </div>
    </details>
  );
}
