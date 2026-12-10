"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client";
import { SPAM_CLEAR_REASONS, SPAM_LABEL, type Lead } from "@/lib/types";

/** Shown on a flagged lead. One tap on a reason clears it. Only an admin can (the server decides). */
export function SpamHold({ lead, onChanged }: { lead: Lead; onChanged: () => unknown }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  async function clear(reason: string) {
    setBusy(true); setMsg("");
    const { status } = await api(`/api/v1/leads/${lead.id}/clear-spam`, { method: "POST", body: JSON.stringify({ reason }) });
    setBusy(false);
    if (status === 200) await onChanged();
    else setMsg(status === 403 ? "Only an admin can clear this flag." : "That did not work. Try again.");
  }
  return (
    <section role="note" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
      <h2 className="font-semibold">Possible spam: {SPAM_LABEL[lead.spamSuspect]}</h2>
      <p className="mt-1">It could be a real person, so call to check. No attorney gets it until an admin clears the flag.</p>
      <p className="mt-2 font-medium">Not spam, because:</p>
      <div className="mt-1 flex flex-wrap gap-2">
        {Object.entries(SPAM_CLEAR_REASONS).map(([k, v]) => <Button key={k} variant="outline" className="h-11 bg-white" disabled={busy} onClick={() => void clear(k)}>{v}</Button>)}
      </div>
      {msg && <p role="alert" className="mt-2">{msg}</p>}
    </section>
  );
}
