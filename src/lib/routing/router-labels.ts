// Why the router passes over a firm. Its own file so screens can use the words without the router.
export type Blocker = "paused" | "no_terms" | "license" | "at_capacity" | "daily_cap" | "monthly_cap" | "vacation" | "outside_hours";
export const BLOCKER_LABEL: Record<Blocker, string> = {
  paused: "Paused", no_terms: "Terms not accepted", license: "License not checked", at_capacity: "Open leads at capacity",
  daily_cap: "Daily cap reached", monthly_cap: "Monthly cap reached", vacation: "On vacation", outside_hours: "Outside business hours",
};

export const CANCEL_REASONS = { person_asked: "The person asked us not to", handle_myself: "I will handle it myself", wrong_details: "The details are wrong", other: "Other" } as const;
export type CancelReason = keyof typeof CANCEL_REASONS;
