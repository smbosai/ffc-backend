// How a firm has treated the leads it was offered, and the weight that gives it in the router. Pure.
import { ACK_WINDOW_MS, type ReferralState } from "../practice/referral-state";
import { usingDatabase } from "../mode";
import type { Referral } from "../types";

export const SCORE_DAYS = 90;
export const MIN_OFFERS = 10; // fewer than this and the firm gets the neutral weight
export const NEUTRAL_WEIGHT = 0.6;
export const FLOOR_WEIGHT = 0.2; // no firm that can take a lead ever gets less than this
// [CARLOS] The signed rate that scores full marks. A setting: FFC_ROUTING_SIGNED_FULL_MARKS, between 0 and 1.
export const signedFullMarks = () => { const v = Number(process.env.FFC_ROUTING_SIGNED_FULL_MARKS); return v > 0 && v <= 1 ? v : 0.3; };

// [CARLOS] A quick "no" lets us give the lead to someone else at once, so it costs this share of what silence costs.
export const declinePenalty = () => { const v = Number(process.env.FFC_ROUTING_DECLINE_PENALTY ?? ""); return process.env.FFC_ROUTING_DECLINE_PENALTY && v >= 0 && v <= 1 ? v : 0.5; };
// [COUNSEL] Sending more leads to firms that sign more of them. Not in production until counsel says yes:
// FFC_ROUTING_SIGNED_WEIGHT=on. Local sample mode has it on, and =off turns it off anywhere.
export const signedCounts = () => {
  const v = process.env.FFC_ROUTING_SIGNED_WEIGHT;
  return v === "on" || (v !== "off" && process.env.NODE_ENV !== "production" && !usingDatabase());
};

export interface Score { offered: number; acknowledged: number; ackRate: number | null; medianAckMin: number | null; signedRate: number | null; signedUsed: boolean; weight: number; enoughData: boolean }

export function scoreOf(refs: { r: Referral; st: ReferralState }[], now: number): Score {
  const recent = refs.filter(({ r }) => now - Date.parse(r.sentAt) <= SCORE_DAYS * 86_400_000);
  // Acknowledging is judged on the router's offers only. One sent by hand may be worked off the portal, so it never
  // counts against the firm. An offer counts once the firm has had its chance: answered, declined, or the window ran
  // out. One we took back ourselves (withdrawn, or released by a pause) before an answer says nothing about the firm.
  const offered = recent.filter(({ r, st }) => r.sentBy === "system:router"
    && (st.acknowledgedAt || (!st.excused && r.outcome !== "withdrawn" && (r.outcome !== "pending" || now - Date.parse(r.sentAt) > ACK_WINDOW_MS))));
  const acked = offered.filter(({ st }) => st.acknowledgedAt);
  const declined = offered.filter(({ r, st }) => !st.acknowledgedAt && r.outcome === "declined").length;
  // A confirmation staff typed in later is not the firm's response time.
  const mins = acked.filter(({ st }) => !st.confirmedBy).map(({ r, st }) => (Date.parse(st.acknowledgedAt!) - Date.parse(r.sentAt)) / 60_000).sort((a, b) => a - b);
  const median = mins.length ? (mins[Math.floor((mins.length - 1) / 2)] + mins[Math.ceil((mins.length - 1) / 2)]) / 2 : null;
  const ackRate = offered.length ? acked.length / offered.length : null;
  // Signing is judged on every lead the firm took on, however it was sent.
  const taken = recent.filter(({ st }) => st.acknowledgedAt);
  const signedRate = taken.length ? taken.filter(({ r }) => r.outcome === "signed").length / taken.length : null;
  const enoughData = offered.length >= MIN_OFFERS, signedUsed = signedCounts();
  let weight = NEUTRAL_WEIGHT;
  if (enoughData) {
    const answered = (acked.length + declined * (1 - declinePenalty())) / offered.length;
    const speed = median === null ? 0 : 1 - Math.min(median / (ACK_WINDOW_MS / 60_000), 1);
    const reply = 0.5 * answered + 0.25 * speed;
    weight = Math.max(FLOOR_WEIGHT, signedUsed ? reply + 0.25 * Math.min((signedRate ?? 0) / signedFullMarks(), 1) : reply / 0.75);
  }
  return { offered: offered.length, acknowledged: acked.length, ackRate, medianAckMin: median, signedRate, signedUsed, weight: Math.round(weight * 100) / 100, enoughData };
}
