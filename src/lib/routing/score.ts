// How a firm has treated the leads it was offered, and the weight that gives it in the router. Pure.
import { ACK_WINDOW_MS, type ReferralState } from "../practice/referral-state";
import type { Referral } from "../types";

export const SCORE_DAYS = 90;
export const MIN_OFFERS = 10; // fewer than this and the firm gets the neutral weight
export const NEUTRAL_WEIGHT = 0.6;
export const FLOOR_WEIGHT = 0.2; // no firm that can take a lead ever gets less than this
const SIGNED_FULL_MARKS = 0.3; // [CARLOS] a signed rate of 30% or better scores full marks

export interface Score { offered: number; acknowledged: number; ackRate: number | null; medianAckMin: number | null; signedRate: number | null; weight: number; enoughData: boolean }

export function scoreOf(refs: { r: Referral; st: ReferralState }[], now: number): Score {
  // An offer counts once the firm has had its chance: answered, declined, or the window ran out. Referrals we took
  // back ourselves (withdrawn, or released by a pause) before an answer say nothing about the firm.
  const offered = refs.filter(({ r, st }) => now - Date.parse(r.sentAt) <= SCORE_DAYS * 86_400_000
    && (st.acknowledgedAt || (!st.excused && r.outcome !== "withdrawn" && (r.outcome !== "pending" || now - Date.parse(r.sentAt) > ACK_WINDOW_MS))));
  const acked = offered.filter(({ st }) => st.acknowledgedAt);
  // A confirmation staff typed in later is not the firm's response time.
  const mins = acked.filter(({ st }) => !st.confirmedBy).map(({ r, st }) => (Date.parse(st.acknowledgedAt!) - Date.parse(r.sentAt)) / 60_000).sort((a, b) => a - b);
  const median = mins.length ? (mins[Math.floor((mins.length - 1) / 2)] + mins[Math.ceil((mins.length - 1) / 2)]) / 2 : null;
  const ackRate = offered.length ? acked.length / offered.length : null;
  const signedRate = acked.length ? acked.filter(({ r }) => r.outcome === "signed").length / acked.length : null;
  const enoughData = offered.length >= MIN_OFFERS;
  let weight = NEUTRAL_WEIGHT;
  if (enoughData) {
    const speed = median === null ? 0 : 1 - Math.min(median / (ACK_WINDOW_MS / 60_000), 1);
    weight = Math.max(FLOOR_WEIGHT, 0.5 * ackRate! + 0.25 * speed + 0.25 * Math.min((signedRate ?? 0) / SIGNED_FULL_MARKS, 1));
  }
  return { offered: offered.length, acknowledged: acked.length, ackRate, medianAckMin: median, signedRate, weight: Math.round(weight * 100) / 100, enoughData };
}
