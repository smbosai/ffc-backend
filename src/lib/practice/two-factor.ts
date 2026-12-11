// Two-step sign-in for firm members (authenticator app + one-time backup codes). Firm accounts are not Better Auth
// users yet, so this uses the same TOTP code the plugin uses. SAMPLE MODE ONLY, like the member store it belongs to.
// With real firm accounts these move to the database (secret encrypted) or onto the plugin.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { devNoAuth } from "../mode";

export const MAX_WRONG_CODES = 5;
export const LOCK_MS = 15 * 60_000;
const BACKUP_CODES = 10;
/** The sample firm members' fixed key, only while the dev "login off" switch takes effect (see mode.ts: local dev server, fake data). */
export const DEV_TOTP_SECRET = "ffc-dev-only-totp-secret-not-real";
export const devTotpKey = () => (devNoAuth() ? base32.encode(DEV_TOTP_SECRET, { padding: false }) : "");

interface Factor { secret: string; confirmed: boolean; backup: Set<string>; lastStep: number; wrong: number; lockedUntil: number }
const g = globalThis as unknown as { __ffcTwoFactor?: Map<string, Factor> };
const all = () => (g.__ffcTwoFactor ??= new Map());
const fresh = (secret: string, confirmed: boolean): Factor => ({ secret, confirmed, backup: new Set(), lastStep: 0, wrong: 0, lockedUntil: 0 });
const sha = (v: string) => createHash("sha256").update(v).digest("hex");
const plain = (code: string) => code.toLowerCase().replace(/[^a-z0-9]/g, "");

function factor(memberId: string): Factor | undefined {
  if (!all().has(memberId) && memberId.startsWith("sample-member-") && devNoAuth()) all().set(memberId, fresh(DEV_TOTP_SECRET, true));
  return all().get(memberId);
}
export const isEnrolled = (memberId: string) => Boolean(factor(memberId)?.confirmed);

/** A new key to put in the authenticator app. Nothing counts until a code from it is accepted. */
export function startEnrolment(memberId: string, email: string): { key: string; uri: string } | "already_enrolled" {
  if (isEnrolled(memberId)) return "already_enrolled";
  const secret = factor(memberId)?.secret ?? randomBytes(20).toString("base64url"); // reloading the page keeps the key
  if (!factor(memberId)) all().set(memberId, fresh(secret, false));
  return { key: base32.encode(secret, { padding: false }), uri: createOTP(secret).url("FFC Leads firm portal", email) };
}

/** One attempt. Wrong ones are counted before any await, so parallel guesses cannot slip past the limit. */
async function attempt(f: Factor, input: { code?: string; backupCode?: string }, now: number): Promise<"ok" | "wrong" | "locked"> {
  if (now < f.lockedUntil) return "locked";
  if (++f.wrong >= MAX_WRONG_CODES) { f.lockedUntil = now + LOCK_MS; f.wrong = 0; }
  const right = () => { f.wrong = 0; f.lockedUntil = 0; return "ok" as const; };
  if (input.backupCode) return f.backup.delete(sha(plain(input.backupCode))) ? right() : "wrong"; // single use
  const code = input.code?.replace(/\s/g, "") ?? "";
  if (!/^\d{6}$/.test(code)) return "wrong";
  const step = Math.floor(now / 30_000);
  for (const s of [step - 1, step, step + 1]) {
    const expected = await createOTP(f.secret).hotp(s);
    // `lastStep`: a code that was already used (or an older one) is never accepted again.
    if (timingSafeEqual(Buffer.from(code), Buffer.from(expected)) && s > f.lastStep) { f.lastStep = s; return right(); }
  }
  return "wrong";
}

/** The first accepted code turns it on and returns the backup codes, shown this once. Only their hashes are kept. */
export async function confirmEnrolment(memberId: string, code: string, now = Date.now()): Promise<string[] | "wrong" | "locked" | "not_started"> {
  const f = factor(memberId);
  if (!f || f.confirmed) return "not_started";
  const r = await attempt(f, { code }, now);
  if (r !== "ok") return r;
  f.confirmed = true;
  const codes = Array.from({ length: BACKUP_CODES }, () => randomBytes(5).toString("hex").replace(/^(.{5})/, "$1-"));
  f.backup = new Set(codes.map((c) => sha(plain(c))));
  return codes;
}

export async function checkSecondFactor(memberId: string, input: { code?: string; backupCode?: string }, now = Date.now()): Promise<"ok" | "wrong" | "locked"> {
  const f = factor(memberId);
  return f?.confirmed ? attempt(f, input, now) : "wrong";
}
export const removeSecondFactor = (memberId: string) => { all().delete(memberId); };
