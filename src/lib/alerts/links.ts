// The link in an alert: signed, for one member and one referral, 15 minutes, used once. It grants nothing by itself:
// it is only spent by a signed-in member, so a mail scanner that fetches it uses nothing up, and it never acknowledges.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const LINK_MINUTES = 15;
const g = globalThis as unknown as { __ffcAlertLinks?: { secret: string; used: Map<string, number> } };
const state = () => (g.__ffcAlertLinks ??= { secret: randomBytes(32).toString("hex"), used: new Map() });
const sign = (body: string) => createHmac("sha256", process.env.FFC_ALERT_LINK_SECRET || state().secret).update(body).digest("base64url");

export function makeLink(referralId: string, memberId: string, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify([referralId, memberId, now + LINK_MINUTES * 60_000, randomBytes(8).toString("hex")])).toString("base64url");
  return `${process.env.FFC_APP_URL ?? ""}/practice#o=${body}.${sign(body)}`;
}

/** The referral the link points at, spending it; null if forged, expired, used, or made for someone else. */
export function spendLink(token: string, memberId: string, now = Date.now()): string | null {
  const [body, mac, extra] = token.split(".");
  if (!body || !mac || extra !== undefined) return null;
  const want = Buffer.from(sign(body)), got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const [referralId, forMember, expires] = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as [string, string, number];
  const used = state().used;
  for (const [k, until] of used) if (until < now) used.delete(k);
  if (forMember !== memberId || expires < now || used.has(mac)) return null;
  used.set(mac, expires);
  return referralId;
}
