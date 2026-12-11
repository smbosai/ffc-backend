// One ladder for every referral: alert on assignment, reminder, staff alert, then (only where autoReassign is set,
// i.e. the router assigned it) the lead moves on. The move itself is the router's sweep. SAMPLE MODE ONLY.
import { members, practicesOn } from "../practice/store";
import { ladderSettings, referralState } from "../practice/referral-state";
import { PRACTICES } from "../practices";
import { store } from "../store";
import type { Referral } from "../types";
import { makeLink, LINK_MINUTES } from "./links";
import { deliver, outbox, type Sent } from "./notifier";
import { onDuty, prefsOf } from "./prefs";

export interface Step { referralId: string; leadId: string; attorneyId: string; firm: string; text: string; sentAt: string; autoReassign: boolean; remindMin: number; staffMin: number; remindedAt: string; staffAlertedAt: string }
const g = globalThis as unknown as { __ffcLadder?: Map<string, Step> };
const ladder = () => (g.__ffcLadder ??= new Map());

/** On-duty members; if nobody is, or none of them can be reached, every active owner so a lead is never silent. */
async function tellFirm(step: Step, kind: Sent["kind"], now: number) {
  const active = members(step.attorneyId).filter((m) => m.active);
  const send = async (m: (typeof active)[number], channel: "email" | "sms", to: string) =>
    deliver({ channel, to, text: `FaultFreeClaims: ${kind === "reminder" ? "Reminder. " : ""}${step.text}. Open: ${makeLink(step.referralId, m.id, now)} (works once, for ${LINK_MINUTES} minutes)` }, { audience: "firm", attorneyId: step.attorneyId, referralId: step.referralId, kind }, now);
  let n = 0;
  for (const m of active) {
    const p = prefsOf(m.id);
    if (!onDuty(p, now)) continue;
    if (p.email && (await send(m, "email", m.email))) n++;
    if (p.sms && p.phone && (await send(m, "sms", p.phone))) n++;
  }
  if (!n) for (const m of active.filter((x) => x.role === "owner")) if (await send(m, "email", m.email)) n++;
  return n;
}

const audit = (s: Step, action: "alert.sent" | "alert.reminder" | "alert.staff", detail: Record<string, string>) =>
  store.record({ leadId: s.leadId, actor: "system:alerts", action, detail: { referralId: s.referralId, attorneyId: s.attorneyId, ...detail } });

/** Call once for every new referral. Never throws: an alert that fails must not undo the assignment. */
export async function alertAssigned(r: Referral, now = Date.now()): Promise<void> {
  if (!practicesOn() || ladder().has(r.id)) return;
  try {
    const set = ladderSettings(), st = referralState(r.id);
    st.autoReassign = r.sentBy === "system:router";
    st.windowMs = set.reassignMin * 60_000;
    const lead = await store.get(r.leadId);
    if (!lead) return;
    // Only the type from our own list and the state: nothing the person typed.
    const type = PRACTICES.find((p) => p.slug === lead.source.practice)?.name ?? "accident";
    const state = /^[A-Z]{2}$/.test(lead.state) ? lead.state : "your area";
    const step: Step = { referralId: r.id, leadId: r.leadId, attorneyId: r.attorneyId, firm: r.firm, text: `New ${type} lead in ${state}`, sentAt: r.sentAt, autoReassign: st.autoReassign, remindMin: set.remindMin, staffMin: set.staffMin, remindedAt: "", staffAlertedAt: "" };
    ladder().set(r.id, step);
    await audit(step, "alert.sent", { messages: String(await tellFirm(step, "new", now)) });
  } catch (e) {
    console.error("alert failed", r.id, e instanceof Error ? e.name : "");
  }
}

/** A deletion request: no more reminders, and the logged messages go (they carry only type, state and a link). */
export function eraseAlerts(referralIds: string[]) {
  for (const id of referralIds) ladder().delete(id);
  const kept = outbox().filter((m) => !referralIds.includes(m.referralId));
  outbox().splice(0, outbox().length, ...kept);
}

/** Referrals still waiting for the firm. Anything answered or taken back drops off the ladder. */
async function waiting(): Promise<Step[]> {
  const out: Step[] = [];
  for (const s of [...ladder().values()]) {
    const r = await store.referral(s.referralId), st = referralState(s.referralId);
    if (!r || r.outcome !== "pending" || st.acknowledgedAt || st.revokedAt) ladder().delete(s.referralId);
    else out.push(s);
  }
  return out;
}

export async function sweepAlerts(now = Date.now()): Promise<void> {
  if (!practicesOn()) return;
  for (const s of await waiting()) {
    const age = now - Date.parse(s.sentAt);
    if (!s.remindedAt && age >= s.remindMin * 60_000) {
      s.remindedAt = new Date(now).toISOString(); // claimed before any await
      await audit(s, "alert.reminder", { messages: String(await tellFirm(s, "reminder", now)) });
    }
    if (!s.staffAlertedAt && age >= s.staffMin * 60_000) {
      s.staffAlertedAt = new Date(now).toISOString();
      await deliver({ channel: "email", to: "FFC staff", text: `${s.firm} has not answered for ${s.staffMin} minutes: ${s.text}.${s.autoReassign ? " It moves to the next firm if they stay silent." : " It was sent by hand and will not move by itself."}` }, { audience: "staff", attorneyId: s.attorneyId, referralId: s.referralId, kind: "staff_alert" }, now);
      await audit(s, "alert.staff", { autoReassign: String(s.autoReassign) });
    }
  }
}

export const waitingOnFirms = async () => (await waiting()).sort((a, b) => a.sentAt.localeCompare(b.sentAt));
