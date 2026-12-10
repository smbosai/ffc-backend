"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { api } from "@/lib/client";
import { SPAM_CLEAR_REASONS, SPAM_LABEL, type Lead } from "@/lib/types";

/** Shown on a flagged lead. Anyone on staff sees why; only an admin can clear it (the server decides). */
export function SpamHold({ lead, onChanged }: { lead: Lead; onChanged: () => unknown }) {
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState("");
  async function clear() {
    const { status } = await api(`/api/v1/leads/${lead.id}/clear-spam`, { method: "POST", body: JSON.stringify({ reason }) });
    if (status === 200) await onChanged();
    else setMsg(status === 403 ? "Only an admin can clear this flag." : "That did not work. Try again.");
  }
  return (
    <section role="note" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
      <h2 className="font-semibold">Possible spam: {SPAM_LABEL[lead.spamSuspect]}</h2>
      <p className="mt-1">It could be a real person, so call to check. No attorney gets it until an admin clears the flag.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <NativeSelect aria-label="Reason for clearing" value={reason} onChange={(e) => setReason(e.target.value)} className="[&>select]:h-11 [&>select]:bg-white">
          <NativeSelectOption value="">Reason…</NativeSelectOption>{Object.entries(SPAM_CLEAR_REASONS).map(([k, v]) => <NativeSelectOption key={k} value={k}>{v}</NativeSelectOption>)}
        </NativeSelect>
        <Button className="h-11" disabled={!reason} onClick={() => void clear()}>Not spam</Button>
      </div>
      {msg && <p role="alert" className="mt-2">{msg}</p>}
    </section>
  );
}
