// Reminders to a firm that has acknowledged a lead and not given a final answer, and the staff list of who is late.
// They stop when the answer is final, the referral is withdrawn, or the firm is paused. SAMPLE MODE ONLY.
import { usingDatabase } from "../mode";
import { referralState } from "../practice/referral-state";
import { isReceiving } from "../receiving";
import { store } from "../store";
import type { Referral } from "../types";
import { addMessage, thread } from "./threads";

export const FOLLOW_UP_HOURS = [48, 7 * 24, 30 * 24, 60 * 24]; // after the firm acknowledges
const PROMPT = "How is this lead going? Please record an update: contacted, consultation set, signed, not signed, or unable to reach.";
const NUDGE = "FaultFreeClaims is asking for an update on this lead.";
export const isFinal = (r: Pick<Referral, "outcome">) => ["signed", "declined", "expired", "withdrawn"].includes(r.outcome);

const g = globalThis as unknown as { __ffcFollowUps?: { steps: Map<string, number>; nudged: Map<string, number>; updated: Map<string, number> } };
const state = () => (g.__ffcFollowUps ??= { steps: new Map(), nudged: new Map(), updated: new Map() });
/** The firm recorded an update. */
export const firmUpdated = (referralId: string) => { state().updated.set(referralId, Date.now()); };

/** Acknowledged referrals still waiting for a final answer, with a firm that is receiving. */
async function open() {
  const out: { r: Referral; ackAt: number }[] = [];
  if (usingDatabase()) return out;
  for (const l of await store.list({ status: "sent_to_attorney" }))
    for (const r of await store.referrals(l.id)) {
      const st = referralState(r.id);
      if (st.acknowledgedAt && !st.revokedAt && !isFinal(r) && isReceiving(r.attorneyId)) out.push({ r, ackAt: Date.parse(st.acknowledgedAt) });
    }
  return out;
}
const dueSteps = (ackAt: number, now: number) => FOLLOW_UP_HOURS.filter((h) => now - ackAt >= h * 3600_000).length;
const lastFromFirm = (referralId: string) => Math.max(state().updated.get(referralId) ?? 0, ...thread(referralId).filter((m) => m.from === "firm").map((m) => Date.parse(m.at)));

/** Posts at most one reminder per referral per step. Safe to run twice. */
export async function sweepFollowUps(now: number = Date.now()): Promise<number> {
  let n = 0;
  for (const { r, ackAt } of await open()) {
    const due = dueSteps(ackAt, now);
    if (due <= (state().steps.get(r.id) ?? 0)) continue;
    state().steps.set(r.id, due); // claimed before any await
    addMessage(r, "system", "Reminder", PROMPT);
    await store.record({ leadId: r.leadId, actor: "system:followups", action: "followup.prompted", detail: { referralId: r.id, step: String(due) } });
    n++;
  }
  return n;
}

/** Late = a reminder step has passed and the firm has said nothing since it came due. */
export async function overdue(now: number = Date.now()) {
  return (await open()).flatMap(({ r, ackAt }) => {
    const due = dueSteps(ackAt, now), last = lastFromFirm(r.id);
    if (!due || last >= ackAt + FOLLOW_UP_HOURS[due - 1] * 3600_000) return [];
    const nudged = state().nudged.get(r.id);
    return [{ leadId: r.leadId, referralId: r.id, firm: r.firm, daysSinceAck: Math.floor((now - ackAt) / 86_400_000), lastFirmAt: last ? new Date(last).toISOString() : null, nudgedAt: nudged ? new Date(nudged).toISOString() : null }];
  });
}

export async function nudge(referralId: string, staffId: string, now: number = Date.now()): Promise<"ok" | "not_found" | "too_soon"> {
  const hit = (await open()).find((x) => x.r.id === referralId);
  if (!hit) return "not_found";
  if (now - (state().nudged.get(referralId) ?? 0) < 24 * 3600_000) return "too_soon";
  state().nudged.set(referralId, now);
  addMessage(hit.r, "system", "FaultFreeClaims", NUDGE);
  await store.record({ leadId: hit.r.leadId, actor: staffId, action: "followup.nudged", detail: { referralId } });
  return "ok";
}
