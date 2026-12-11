// Words and shapes the dashboard screen shares with the report, without the data code.
export const MISS_REASONS = {
  spam_hold: "Held as possible spam", needs_review: "Needed review", closed: "Firms were closed", no_firm: "No firm could take it",
  limit: "Hourly assignment limit", staff: "Staff took it first", error: "Router error", slow: "Assigned late", not_routed: "Not routed automatically",
} as const;
export type MissReason = keyof typeof MISS_REASONS;

export interface Times { n: number; median: number; p90: number }
export interface Share { hit: number; of: number }
export interface SpeedRow { key: string; leads: number; within90: Share; within15: Share; toAssign: Times | null; toAck: Times | null; toOutcome: Times | null; takenBack?: { ffc: number; firm: number } }
export type { SpeedReport } from "./speed";
