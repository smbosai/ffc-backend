// "Trust this device for 30 days": a random value in an httpOnly cookie, known here only by its hash and tied to one
// member. Not rolling: 30 days after trusting, a code is asked again. SAMPLE MODE ONLY, like the member store.
import { createHash, randomBytes, randomUUID } from "node:crypto";

export const TRUST_DAYS = 30;
interface Device { id: string; memberId: string; label: string; createdAt: string; lastUsedAt: string; expires: number }
const g = globalThis as unknown as { __ffcDevices?: Map<string, Device> };
const all = () => (g.__ffcDevices ??= new Map());
const sha = (v: string) => createHash("sha256").update(v).digest("hex");
// One cookie per member, so two people sharing an office computer do not undo each other.
const cookieName = (memberId: string) => `ffc_trust_${sha(memberId).slice(0, 12)}`;

export function deviceLabel(userAgent: string): string {
  const pick = (list: [RegExp, string][], other: string) => list.find(([re]) => re.test(userAgent))?.[1] ?? other;
  return `${pick([[/Edg/, "Edge"], [/OPR/, "Opera"], [/Firefox|FxiOS/, "Firefox"], [/Chrome|CriOS/, "Chrome"], [/Safari/, "Safari"]], "A browser")} on ${pick([[/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Android/, "Android"], [/Windows/, "Windows"], [/Mac/, "Mac"], [/Linux/, "Linux"]], "an unknown device")}`;
}

export function trustDevice(memberId: string, userAgent: string, secure: boolean, now = Date.now()): { id: string; cookie: string } {
  const token = randomBytes(32).toString("base64url"), id = randomUUID();
  all().set(sha(token), { id, memberId, label: deviceLabel(userAgent), createdAt: new Date(now).toISOString(), lastUsedAt: new Date(now).toISOString(), expires: now + TRUST_DAYS * 86_400_000 });
  return { id, cookie: `${cookieName(memberId)}=${token}; Path=/api/v1/practice; HttpOnly; SameSite=Strict; Max-Age=${TRUST_DAYS * 86_400}${secure ? "; Secure" : ""}` };
}

/** The trusted device this request comes from, for this member, or null. */
export function trustedDevice(memberId: string, cookieHeader: string, now = Date.now()): string | null {
  const token = cookieHeader.split(";").map((c) => c.trim()).find((c) => c.startsWith(`${cookieName(memberId)}=`))?.split("=")[1] ?? "";
  const d = token ? all().get(sha(token)) : undefined;
  if (!d || d.memberId !== memberId || d.expires <= now) return null;
  d.lastUsedAt = new Date(now).toISOString();
  return d.id;
}

export const devicesOf = (memberId: string, now = Date.now()) => [...all().values()].filter((d) => d.memberId === memberId && d.expires > now)
  .map(({ id, label, createdAt, lastUsedAt }) => ({ id, label, createdAt, lastUsedAt }));

export function forgetDevices(memberId: string, keepId = "") {
  for (const [k, d] of all()) if (d.memberId === memberId && d.id !== keepId) all().delete(k);
}
