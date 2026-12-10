export const PRESENCE = ["available", "busy", "away"] as const;
export type Presence = (typeof PRESENCE)[number];
export const PRESENCE_LABEL: Record<Presence, string> = { available: "Available", busy: "Busy", away: "Away" };

/** Who a call can be handed to. An id only: the number lives on the server (TODO with a real provider). */
export const TRANSFER_TARGETS = { supervisor: "Supervisor" } as const;
export type TransferTarget = keyof typeof TRANSFER_TARGETS;

export const MANUAL_DISPOSITIONS = ["not_qualified", "wrong_number", "callback"] as const;
export type Disposition = (typeof MANUAL_DISPOSITIONS)[number] | "lead_created" | "";
export const DISPOSITION_LABEL: Record<Exclude<Disposition, "">, string> = { lead_created: "Lead created", not_qualified: "Not qualified", wrong_number: "Wrong number", callback: "Call back later" };

/** ringing -> active -> ended. "declined" = nobody here took it; "to_ai" = nobody was Available (AI agent TODO). */
export type CallState = "ringing" | "active" | "ended" | "declined" | "to_ai";

export interface Call {
  id: string; from: string; lang: "en" | "es"; state: CallState; startedAt: string; answeredAt: string | null; endedAt: string | null;
  agentId: string; agentName: string; declinedBy: string[]; muted: boolean; held: boolean; transferredTo: string;
  disposition: Disposition; notes: string; leadId: string;
}
/** What the browser gets: the number is masked unless this person answered the call. */
export type CallView = Omit<Call, "declinedBy"> & { mine: boolean };
