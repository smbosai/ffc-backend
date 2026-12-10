// Least liability cover a private driver must carry, in $ thousands: per person / per accident / property.
// Team rule: a legal fact needs a source, the date it was checked and a person's sign-off. A row without all three is
// NOT used in the tier and its figure is not shown. The figures below are unchecked candidates from
// site-audit/07-lead-value.md; ffc-strategy fills source_url and checked_on, Carlos signs off.
export interface LimitRow { text: string; noInjuryCover?: boolean; source_url: string; checked_on: string; signed_off_by: string }
const unchecked = { source_url: "", checked_on: "", signed_off_by: "" };
export const STATE_LIMITS: Record<string, LimitRow> = {
  NC: { text: "50/100/50 (since 2025-07-01)", ...unchecked },
  GA: { text: "25/50/25", ...unchecked },
  AL: { text: "25/50/25", ...unchecked },
  FL: { text: "no required injury cover ($10k PIP, $10k property)", noInjuryCover: true, ...unchecked },
  TN: { text: "25/50/25", ...unchecked },
  SC: { text: "25/50/25", ...unchecked },
  MS: { text: "25/50/25", ...unchecked },
  LA: { text: "15/30/25", ...unchecked },
};
export const usable = (r: LimitRow | undefined): r is LimitRow => !!(r && r.source_url && r.checked_on && r.signed_off_by);
