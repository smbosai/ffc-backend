// What a referral has been through on the firm's side. In memory (sample mode): no migration before review.
export const ACK_WINDOW_MS = 15 * 60_000; // [CARLOS] 24/7 or business hours
export interface ReferralState { acknowledgedAt: string | null; revokedAt: string | null; confirmedBy?: "phone" | "email"; excused?: boolean } // excused: we took it back, not the firm's miss

const g = globalThis as unknown as { __ffcReferralState?: Map<string, ReferralState> };
const map = () => (g.__ffcReferralState ??= new Map());
export const referralState = (id: string): ReferralState => {
  let s = map().get(id);
  if (!s) map().set(id, (s = { acknowledgedAt: null, revokedAt: null }));
  return s;
};
