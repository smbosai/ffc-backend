// What a referral has been through on the firm's side. In memory (sample mode): no migration before review.
export const ACK_WINDOW_MS = 15 * 60_000; // [CARLOS] 24/7 or business hours
export interface ReferralState {
  acknowledgedAt: string | null; revokedAt: string | null; confirmedBy?: "phone" | "email";
  autoReassign?: boolean; windowMs?: number; // fixed when the firm is alerted (../alerts/ladder)
  excused?: boolean; // we took it back, not the firm's miss
  pausedBy?: "ffc" | "firm"; // taken back because the firm was paused, and by whom
}

/** The ladder's timings. A change applies to referrals made after it. */
export interface LadderSettings { remindMin: number; staffMin: number; reassignMin: number }
export const DEFAULT_LADDER: LadderSettings = { remindMin: 5, staffMin: 10, reassignMin: ACK_WINDOW_MS / 60_000 };
const l = globalThis as unknown as { __ffcLadderSettings?: LadderSettings };
export const ladderSettings = (): LadderSettings => l.__ffcLadderSettings ?? DEFAULT_LADDER;
export function saveLadderSettings(b: unknown): LadderSettings | null {
  const v = parseLadder(b);
  return v && (l.__ffcLadderSettings = v);
}
export function parseLadder(b: unknown): LadderSettings | null {
  const d = b as Partial<LadderSettings> | null;
  const v = [d?.remindMin, d?.staffMin, d?.reassignMin];
  if (!v.every((x) => Number.isInteger(x) && x! >= 1 && x! <= 120) || !(v[0]! < v[1]! && v[1]! < v[2]!)) return null;
  return { remindMin: v[0]!, staffMin: v[1]!, reassignMin: v[2]! };
}

const g = globalThis as unknown as { __ffcReferralState?: Map<string, ReferralState> };
const map = () => (g.__ffcReferralState ??= new Map());
export const referralState = (id: string): ReferralState => {
  let s = map().get(id);
  if (!s) map().set(id, (s = { acknowledgedAt: null, revokedAt: null }));
  return s;
};

/** When an unanswered referral moves on by itself, or null if it never does (staff sent it by hand). */
export function ackDeadline(r: { id: string; sentBy: string; sentAt: string }): number | null {
  const s = referralState(r.id);
  return (s.autoReassign ?? r.sentBy === "system:router") ? Date.parse(r.sentAt) + (s.windowMs ?? ACK_WINDOW_MS) : null;
}
