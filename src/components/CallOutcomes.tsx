"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client";
import type { Outcome } from "@/lib/outcomes";
import type { LeadStatus } from "@/lib/types";

const TEXT: Record<Outcome, { button: string; confirm: string }> = {
  has_lawyer: { button: "Says they have a lawyer", confirm: "This marks them as having a lawyer, stops any automatic assignment and closes the lead." },
  asked_to_stop: { button: "Asked us to stop", confirm: "This puts their number on do-not-contact, stops any automatic assignment and closes the lead." },
};

/** One tap to choose, one to confirm. */
export function CallOutcomes({ leadId, status, represented, doNotContact, onDone }: { leadId: string; status: LeadStatus; represented?: string; doNotContact?: boolean; onDone: () => void | Promise<void> }) {
  const [asking, setAsking] = useState<Outcome | null>(null);
  const [msg, setMsg] = useState("");
  const offer: Outcome[] = [
    ...(status === "signed" || (status === "closed_lost" && represented === "yes") ? [] : ["has_lawyer" as const]),
    ...(doNotContact ? [] : ["asked_to_stop" as const]),
  ];
  async function record(outcome: Outcome) {
    const r = await api(`/api/v1/leads/${leadId}/outcome`, { method: "POST", body: JSON.stringify({ outcome }) });
    setAsking(null);
    setMsg(r.status === 200 ? "" : "Could not record that. Reload and try again.");
    await onDone();
  }
  if (!offer.length) return null;
  const warning = asking && (status === "signed" ? "This puts their number on do-not-contact. The signed case stays with its firm."
    : TEXT[asking].confirm + (status === "sent_to_attorney" ? " The firm that has it loses it." : "") + (status === "sent_to_attorney" && asking === "has_lawyer" ? " If the lawyer they mean is that firm, do not use this." : ""));
  return (
    <div className="flex flex-col gap-2">
      {asking ? (
        <div role="alert" className="flex flex-col gap-2 rounded-lg bg-amber-100 p-2 text-sm text-amber-900">
          <p>{warning}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="destructive" className="min-h-11" onClick={() => void record(asking)}>Confirm: {TEXT[asking].button.toLowerCase()}</Button>
            <Button variant="outline" className="min-h-11 bg-white" onClick={() => setAsking(null)}>Back</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">{offer.map((o) => <Button key={o} variant="outline" className="min-h-11" onClick={() => setAsking(o)}>{TEXT[o].button}</Button>)}</div>
      )}
      {msg && <p role="status" className="text-sm">{msg}</p>}
    </div>
  );
}
