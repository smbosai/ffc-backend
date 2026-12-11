// Firm sign-in in tests goes through the real second step: set up once, then use a backup code (a TOTP code cannot be
// used twice within its half minute).
import assert from "node:assert/strict";
import { createOTP } from "@better-auth/utils/otp";
import { base32 } from "@better-auth/utils/base32";
import { completeSignIn, enrol, signIn } from "../src/lib/practice/store";

const codes = new Map<string, string[]>();
/** One of the unused backup codes of someone firmSignIn has set up. */
export const backup = (email: string, i: number) => codes.get(email.toLowerCase())![i];
export const totpFor = async (key: string) => createOTP(new TextDecoder().decode(base32.decode(key))).totp();
const as = (token: string) => new Request("http://x/", { headers: { authorization: `Bearer ${token}` } });

export async function firmSignIn(email: string, password: string): Promise<{ token: string } | null> {
  const s = await signIn(email, password);
  if (!s) return null;
  if ("challenge" in s) {
    const r = await completeSignIn(s.challenge, { backupCode: codes.get(email.toLowerCase())!.shift()! });
    assert.ok(typeof r === "object", `second step for ${email}: ${String(r)}`);
    return r;
  }
  const start = await enrol(as(s.token));
  assert.ok(typeof start === "object" && "key" in start);
  const done = await enrol(as(s.token), await totpFor(start.key));
  assert.ok(typeof done === "object" && "backupCodes" in done);
  codes.set(email.toLowerCase(), [...done.backupCodes]);
  return { token: s.token };
}
