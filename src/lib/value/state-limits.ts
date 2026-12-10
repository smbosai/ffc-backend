// Least liability cover a private driver must carry, in $ thousands: per person / per accident / property.
// From site-audit/07-lead-value.md (2026-12-10). None is checked against a state insurance department yet;
// `confirmed: false` rows are from memory only and the screen says "unconfirmed".
export const STATE_LIMITS: Record<string, { text: string; confirmed: boolean; noInjuryCover?: boolean }> = {
  NC: { text: "50/100/50 (since 2025-07-01)", confirmed: true },
  GA: { text: "25/50/25", confirmed: true },
  AL: { text: "25/50/25", confirmed: true },
  FL: { text: "no required injury cover ($10k PIP, $10k property)", confirmed: true, noInjuryCover: true },
  TN: { text: "25/50/25", confirmed: false },
  SC: { text: "25/50/25", confirmed: false },
  MS: { text: "25/50/25", confirmed: false },
  LA: { text: "15/30/25", confirmed: false },
};
