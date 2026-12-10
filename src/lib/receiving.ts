// "Receiving leads: ON / OFF" per firm. The ONE switch for this (it replaces the router's old `accepting` flag).
// It is not the account switch (attorney.active), which signs the firm out. SAMPLE MODE: kept in memory, no migration.
export const PAUSE_REASONS = { billing: "Billing", capacity: "Capacity", quality: "Quality", firm_request: "Firm request", other: "Other" } as const;
export type PauseReason = keyof typeof PAUSE_REASONS;
export interface Pause { by: "ffc" | "firm"; reason: PauseReason; note: string; resumeOn: string; at: string } // resumeOn: YYYY-MM-DD or ""

const g = globalThis as unknown as { __ffcPaused?: Map<string, Pause> };
export const pauses = () => (g.__ffcPaused ??= new Map());
const today = (now: number) => new Date(now).toISOString().slice(0, 10); // UTC
export const resumeDue = (p: Pause, now: number = Date.now()) => Boolean(p.resumeOn) && today(now) >= p.resumeOn;

/** The pause in force, or null. A pause past its resume date no longer counts, even before the sweeper clears it. */
export const pauseOf = (attorneyId: string, now: number = Date.now()): Pause | null => {
  const p = pauses().get(attorneyId);
  return p && !resumeDue(p, now) ? p : null;
};
export const isReceiving = (attorneyId: string) => !pauseOf(attorneyId);

export function parsePause(b: Record<string, unknown>, now: number = Date.now()): Omit<Pause, "by" | "at"> | null {
  const resumeOn = typeof b.resumeOn === "string" ? b.resumeOn : "";
  if (typeof b.reason !== "string" || !Object.hasOwn(PAUSE_REASONS, b.reason)) return null;
  if (resumeOn && !(/^\d{4}-\d{2}-\d{2}$/.test(resumeOn) && !Number.isNaN(Date.parse(resumeOn)) && resumeOn > today(now))) return null;
  return { reason: b.reason as PauseReason, note: typeof b.note === "string" ? b.note.trim().slice(0, 500) : "", resumeOn };
}
