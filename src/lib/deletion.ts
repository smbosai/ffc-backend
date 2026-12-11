// A person asks us to delete their details. Erases them from the lead and every linked duplicate and from everything
// that copied them; keeps ids, dates, status, ledger rows, the consent seal and the audit log. Admin only.
// [COUNSEL] retention periods, and what a firm that already holds the lead must do, are not decided.
import { eraseAlerts } from "./alerts/ladder";
import { eraseDisputeText } from "./billing/ledger";
import { dncHash } from "./consent-proof";
import { referralState } from "./practice/referral-state";
import { containsContact, eraseThreads } from "./messaging/threads";
import { eraseCalls } from "./phone/store";
import { eraseFirmNotes } from "./practice/store";
import { eraseChat } from "./qualifier/chat-session";
import { cancelHold, withdraw } from "./routing/router";
import { isLiveReferral, store } from "./store";
import type { DeletionRequest, Lead, Referral } from "./types";

export type DeletionResult = "not_found" | "already" | "no_key" | "note_has_details" | { erased: number; firms: string[]; toCheck: string[] };

export async function deleteOnRequest(leadId: string, actor: string, request: DeletionRequest): Promise<DeletionResult> {
  if (!(await store.get(leadId))) return "not_found";
  const members = await store.caseOf(leadId);
  const todo = members.filter((m) => !m.erasure); // a retry after a failure finishes the rest
  if (!todo.length) return "already";
  if (!dncHash("5550000000")) return "no_key"; // without the key the do-not-contact record would be lost
  const note = request.note.toLowerCase();
  if (todo.some((m) => containsContact(request.note, m) || (m.name && note.includes(m.name.toLowerCase())))) return "note_has_details";

  // Found before erasing: afterwards nothing links them. Another name may be another person, so staff decide.
  const mine = new Set(members.map((m) => m.id));
  const others = new Map<string, Lead>();
  for (const m of todo) for (const o of [...(await store.duplicateCandidates(m.id)), ...(await store.relatedLeads(m.id))]) if (!mine.has(o.id) && !o.erasure) others.set(o.id, o);
  for (const id of others.keys()) await store.addNote(id, actor, `URGENT: a deletion request was handled for a request with the same phone or email (lead ${leadId.slice(0, 8)}). Check whether it covers this one too.`);

  const numbers = todo.map((m) => m.phone);
  eraseCalls(numbers);
  const firms = new Set<string>();
  for (const m of todo) {
    const referrals = await store.referrals(m.id);
    // A firm that has opened the lead has the details. One that has not saw none, so its referral is simply taken back.
    const opened = (r: Referral) => Boolean(referralState(r.id).acknowledgedAt) || r.outcome === "accepted" || r.outcome === "signed";
    const live = referrals.filter(isLiveReferral);
    const holding = live.filter(opened).map((r) => r.firm);
    const unopened = live.filter((r) => !opened(r));
    holding.forEach((f) => firms.add(f));
    await cancelHold(m.id, actor, "do_not_contact");
    eraseThreads(referrals.map((r) => r.id));
    eraseFirmNotes(referrals.map((r) => r.id));
    eraseDisputeText(m.id);
    eraseChat(m.id);
    eraseAlerts(referrals.map((r) => r.id));
    // An erased lead never moves to another firm by itself, and can never be sent again (see refer()).
    for (const r of referrals) referralState(r.id).autoReassign = false;
    if (unopened.length) {
      await withdraw(m.id, actor, { reason: "deletion_request" }, (r) => unopened.some((u) => u.id === r.id)); // checked again as each is claimed
      if (!holding.length && m.status === "sent_to_attorney" && (await store.setStatus(m.id, "closed_lost", "system", m.status)) !== "conflict")
        await store.record({ leadId: m.id, actor: "system", action: "lead.move_reason", detail: { from: m.status, to: "closed_lost", reason: "deletion_request" } });
    }
    // Last, because it marks the lead erased. Its notes (staff task, request note) go in with it.
    await store.eraseLead(m.id, actor, request, [
      ...(holding.length ? [`URGENT: deletion request. ${holding.join(", ")} holds this lead: tell the firm. Counsel decides what the firm must do.`] : []),
      ...(unopened.length ? [`Deletion request: the referral to ${unopened.map((r) => r.firm).join(", ")} was withdrawn before the firm opened it.`] : []),
      ...(request.note && m.id === leadId ? [`Deletion request note: ${request.note}`] : []),
    ]);
  }
  return { erased: todo.length, firms: [...firms], toCheck: [...others.keys()] };
}
