"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client";
import type { Outcome } from "@/lib/outcomes";
import type { LeadStatus } from "@/lib/types";

const TEXT: Record<Outcome, { button: string; confirm: string; withFirm: string }> = {
  has_lawyer: { button: "Says they have a lawyer", confirm: "This marks them as having a lawyer, stops any automatic assignment and closes the lead.",
    withFirm: "A firm has this lead. Next you will be asked whether to take it back from them." },
  asked_to_stop: { button: "Asked us to stop", confirm: "This puts their number on do-not-contact, stops any automatic assignment and closes the lead.",
    withFirm: "This puts their number on do-not-contact and tells the firm. Next you will be asked whether to take the lead back." },
};

/** One tap to choose, one to confirm. */
export function CallOutcomes({ leadId, status, represented, doNotContact, onDone }: { leadId: string; status: LeadStatus; represented?: string; doNotContact?: boolean; onDone: () => void | Promise<void> }) {
  const [asking, setAsking] = useState<Outcome | null>(null);
  const [msg, setMsg] = useState("");
  const [notified, setNotified] = useState(false);
  const [firms, setFirms] = useState<string[] | null>(null); // second step: a firm has this lead
  const offer: Outcome[] = [
    ...(status === "signed" || (status === "closed_lost" && represented === "yes") ? [] : ["has_lawyer" as const]),
    ...(doNotContact ? [] : ["asked_to_stop" as const]),
  ];
  async function record(outcome: Outcome, takeBack = false) {
    const r = await api<{ error?: string; firms?: string[]; notified?: boolean }>(`/api/v1/leads/${leadId}/outcome`, { method: "POST", body: JSON.stringify({ outcome, takeBack }) });
    setNotified(Boolean(r.data.notified));
    if (r.data.error === "firm_has_it") { setFirms(r.data.firms ?? []); return; }
    close(r.status !== 200 ? "Could not record that. Reload and try again." : status === "signed" ? `Do-not-contact recorded.${r.data.notified ? " Firm notified." : ""}` : "");
    await onDone();
  }
  const close = (message: string) => { setAsking(null); setFirms(null); setMsg(message); };
  async function keepWithFirm() {
    const stopped = asking === "asked_to_stop"; // already recorded
    if (!stopped) {
      const r = await api(`/api/v1/leads/${leadId}/outcome`, { method: "POST", body: JSON.stringify({ outcome: asking, keep: true }) });
      close(r.status === 200 ? `Noted. ${firms!.join(", ")} still has the lead.` : "Could not record that. Reload and try again.");
      return void (await onDone());
    }
    close(stopped ? `Do-not-contact recorded. ${firms!.join(", ")} still has the lead.${notified ? " Firm notified." : ""}` : "");
    if (stopped) await onDone();
  }
  if (!offer.length && !msg) return null;
  const warning = asking && (firms
    ? `${asking === "asked_to_stop" ? "Their number is now on do-not-contact. " : ""}This takes the lead back from ${firms.join(", ")} and credits them. Continue?`
    : status === "signed" ? "This puts their number on do-not-contact. The signed case stays with its firm."
    : status === "sent_to_attorney" ? TEXT[asking].withFirm : TEXT[asking].confirm);
  return (
    <div className="flex flex-col gap-2">
      {asking ? (
        <div role="alert" className="flex flex-col gap-2 rounded-lg bg-amber-100 p-2 text-sm text-amber-900">
          <p>{warning}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="destructive" className="min-h-11" onClick={() => void record(asking, Boolean(firms))}>{firms ? "Yes, take it back" : `Confirm: ${TEXT[asking].button.toLowerCase()}`}</Button>
            <Button variant="outline" className="min-h-11 bg-white" onClick={() => (firms ? void keepWithFirm() : close(""))}>{firms ? "No, leave it with them" : "Back"}</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">{offer.map((o) => <Button key={o} variant="outline" className="min-h-11" onClick={() => setAsking(o)}>{TEXT[o].button}</Button>)}</div>
      )}
      {msg && <p role="status" className="text-sm">{msg}</p>}
    </div>
  );
}
