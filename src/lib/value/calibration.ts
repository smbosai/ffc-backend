// Does a higher score really mean more signed cases? Compares score bands with what firms did. STAFF ONLY.
// The score is recomputed from the lead as it is NOW, so answers added after intake are included.
import type { Lead, Referral } from "../types";
import { leadScore } from "./lead-score";
import { BANDS, SCORE_VERSION } from "./score-config";

export interface Band { band: string; leads: number; signed: number; notSigned: number; open: number; signedRate: number | null; ownFault: { leads: number; signed: number; notSigned: number } }
const OWN_FAULT = ["partly", "partly_me", "mostly", "mostly_me"];

/** Only leads that reached a firm count. Signed = lead or referral marked signed; not signed = declined, no response or closed. */
export function calibration(rows: { lead: Lead; referrals: Referral[] }[], now: Date = new Date()): { version: string; bands: Band[] } {
  const bands: Band[] = BANDS.map(([a, b]) => ({ band: `${a}-${b}`, leads: 0, signed: 0, notSigned: 0, open: 0, signedRate: null, ownFault: { leads: 0, signed: 0, notSigned: 0 } }));
  for (const { lead, referrals } of rows) {
    if (!referrals.length) continue;
    const band = bands[BANDS.findIndex(([, max]) => leadScore(lead, now).score <= max)];
    const result = lead.status === "signed" || referrals.some((r) => r.outcome === "signed") ? "signed"
      : lead.status === "closed_lost" || referrals.every((r) => r.outcome === "declined" || r.outcome === "no_response") ? "notSigned" : "open";
    band.leads++; band[result]++;
    if (OWN_FAULT.includes(lead.fault)) { band.ownFault.leads++; if (result !== "open") band.ownFault[result]++; }
  }
  for (const b of bands) if (b.signed + b.notSigned) b.signedRate = Math.round((100 * b.signed) / (b.signed + b.notSigned));
  return { version: SCORE_VERSION, bands };
}
