"use client";
import { useState } from "react";
import { api } from "@/lib/client";
import { STOP_LIFT_VERIFICATIONS } from "@/lib/types";

export function NewConsentBanner({ leadId, stoppedAt, receivedAt, onCleared }: { leadId: string; stoppedAt: string; receivedAt: string; onCleared: () => void }) {
  const [verification, setVerification] = useState("");
  const [note, setNote] = useState("");
  const [failed, setFailed] = useState(false);
  const day = (v: string) => new Date(v).toLocaleDateString();
  const needsNote = verification === "spoke_confirmed";
  const clear = async () => {
    if (!window.confirm("Lift do-not-contact for this number?")) return;
    const r = await api(`/api/v1/leads/${leadId}/dnc`, { method: "POST", body: JSON.stringify({ verification, note, confirm: true }) });
    if (r.status !== 200) return setFailed(true);
    onCleared();
  };
  const field = "min-h-11 w-full rounded-lg border border-amber-900 bg-white px-2";
  return (
    <div className="flex flex-col gap-2 rounded-lg bg-amber-100 p-3 text-sm text-amber-900">
      <p className="font-semibold">This number asked to stop on {day(stoppedAt)}. New request on {day(receivedAt)}.</p>
      <p>Held: wait for the person to contact us. Do not call, text or email them to check; a form alone does not show it was them.</p>
      <select aria-label="How the person was confirmed" value={verification} onChange={(e) => setVerification(e.target.value)} className={field}>
        <option value="" disabled>How were they confirmed?</option>
        {Object.entries(STOP_LIFT_VERIFICATIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      {needsNote && <input aria-label="Note" placeholder="How identity was confirmed" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className={field} />}
      <button type="button" disabled={!verification || (needsNote && !note.trim())} onClick={() => void clear()} className="min-h-11 rounded-lg border border-amber-900 px-3 font-semibold disabled:opacity-40">Lift stop</button>
      {failed && <p role="alert">Not changed.</p>}
    </div>
  );
}
