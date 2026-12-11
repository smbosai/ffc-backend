"use client";
import { useState } from "react";
import { api } from "@/lib/client";

export function NewConsentBanner({ leadId, stoppedAt, receivedAt, onCleared }: { leadId: string; stoppedAt: string; receivedAt: string; onCleared: () => void }) {
  const [failed, setFailed] = useState("");
  const day = (v: string) => new Date(v).toLocaleDateString();
  const clear = async () => {
    if (!window.confirm("Lift do-not-contact for this number because they sent a new request with consent?")) return;
    const r = await api(`/api/v1/leads/${leadId}/dnc`, { method: "POST", body: JSON.stringify({ reason: "new_consent", confirm: true }) });
    if (r.status !== 200) return setFailed(r.status === 403 ? "This request has no consent from the person themselves: only an admin can lift the stop." : "Not changed.");
    onCleared();
  };
  return (
    <div className="rounded-lg bg-amber-100 p-3 text-sm text-amber-900">
      <p className="font-semibold">This number asked to stop on {day(stoppedAt)}. New request on {day(receivedAt)}.</p>
      <p>Held: no calls, texts or referral until the stop is lifted.</p>
      <button type="button" onClick={() => void clear()} className="mt-1 min-h-11 rounded-lg border border-amber-900 px-3 font-semibold">Lift stop: new consent</button>
      {failed && <p role="alert">{failed}</p>}
    </div>
  );
}
