// Every number behind the lead score, in one place. Starting guesses by us, NOT fitted to any outcome: tune them from
// the calibration report (/reports/score) once real signed / not-signed outcomes exist.
export const SCORE_VERSION = "score-v1";
export const BASE = 25;
export const WEIGHTS = {
  rules_qualified: 15, rules_needs_review: 0, rules_not_qualified: -30,
  treated: 15, injured: 8, not_injured: -20,
  other_side_at_fault: 12, partly_at_fault: -8, mostly_at_fault: -20,
  accident_this_week: 10, accident_this_month: 6, accident_this_year: 0, accident_older: -10,
  against_company: 8,
  step2_complete: 8,
  chat_engaged: 5,
  email_given: 3,
  phone_invalid: -25,
  deadline_passed: -30,
  possible_spam: -40,
  duplicate: -10,
} as const;
export type Signal = keyof typeof WEIGHTS;
/** "Next to call" sorts by score x this. No tier (has a lawyer) counts as Low. */
export const TIER_FACTOR = { high: 1, medium: 0.75, low: 0.5 } as const;
export const BANDS = [[0, 24], [25, 49], [50, 74], [75, 100]] as const;
export const DRIVERS_SHOWN = 4;
