// Two-step sign-in: the Better Auth setup for staff (on its in-memory adapter) and the firm members' own.
import { test } from "node:test";
import assert from "node:assert/strict";
delete process.env.FFC_LEADS_DATABASE_URL;
process.env.FFC_LEADS_AUTH_SECRET = "test-only-secret-test-only-secret-1234";
import { createOTP } from "@better-auth/utils/otp";
import { base32 } from "@better-auth/utils/base32";
import { memoryAdapter } from "better-auth/adapters/memory";
import { makeAuth } from "../src/lib/auth";
import { staffSetupNeeded } from "../src/lib/session";
import { requirePractice, signIn, completeSignIn, enrol, createFirstOwner, acceptInvite, resetMemberTwoFactor, members } from "../src/lib/practice/store";
import { MAX_WRONG_CODES } from "../src/lib/practice/two-factor";
import { store } from "../src/lib/store";
import { POST as adminReset } from "../src/app/api/v1/attorneys/[id]/members/[memberId]/reset-two-factor/route";
import { GET as adminMembers } from "../src/app/api/v1/attorneys/[id]/members/route";
import { totpFor } from "./practice-helper";

const as = (token: string) => new Request("http://x/", { method: "POST", headers: { authorization: `Bearer ${token}` } });
const PASSWORD = "firm-password-123";
async function newOwner(email: string) {
  const firm = await store.createAttorney({ firm: `FAKE 2FA ${email}`, contactName: "x", phone: "5550100001", email: "f@example.com", states: ["SC"], cities: [], accidentTypes: [], allAccidentTypes: true, languages: ["en"], active: true } as never, "t");
  assert.equal(await acceptInvite(await createFirstOwner(firm.id, email, "FAKE Owner", "t"), PASSWORD), "ok");
  return firm;
}
async function setUp(email: string) {
  const s = (await signIn(email, PASSWORD))!;
  assert.ok("token" in s);
  const start = await enrol(as(s.token));
  assert.ok(typeof start === "object" && "key" in start);
  const done = await enrol(as(s.token), await totpFor(start.key));
  assert.ok(typeof done === "object" && "backupCodes" in done);
  return { token: s.token, key: start.key, backup: done.backupCodes };
}

test("firm member: nothing works until set up; then a code is asked at every sign-in", async () => {
  await newOwner("owner-2fa@example.com");
  const first = (await signIn("owner-2fa@example.com", PASSWORD))!;
  assert.ok("token" in first && first.enrol);
  assert.equal(await requirePractice(as(first.token)), null); // password alone: no leads, no terms
  const second = (await signIn("owner-2fa@example.com", PASSWORD))!;
  assert.ok("token" in second);

  const start = await enrol(as(first.token));
  assert.ok(typeof start === "object" && "key" in start);
  assert.match(start.uri, /^otpauth:\/\/totp\//);
  assert.equal(await enrol(as(first.token), "000000"), "wrong");
  const done = await enrol(as(first.token), await totpFor(start.key));
  assert.ok(typeof done === "object" && "backupCodes" in done);
  assert.equal(done.backupCodes.length, 10);
  assert.ok(await requirePractice(as(first.token)));
  assert.equal(await enrol(as(second.token)), "unauthorized"); // other password-only sessions ended

  const next = (await signIn("owner-2fa@example.com", PASSWORD))!;
  assert.ok("challenge" in next && !("token" in next));
  assert.equal(await completeSignIn(next.challenge, { code: await totpFor(start.key) }), "wrong"); // that code was used
  const r = await completeSignIn(next.challenge, { backupCode: done.backupCodes[0].toUpperCase() });
  assert.ok(typeof r === "object" && (await requirePractice(as(r.token))));
  assert.equal(await completeSignIn(next.challenge, { backupCode: done.backupCodes[1] }), "gone"); // answered once
  const again = (await signIn("owner-2fa@example.com", PASSWORD))!;
  assert.ok("challenge" in again);
  assert.equal(await completeSignIn(again.challenge, { backupCode: done.backupCodes[0] }), "wrong"); // single use
});

test("wrong codes lock the account, also when guessed in parallel; the right code does not help while locked", async () => {
  await newOwner("owner-lock@example.com");
  const { backup } = await setUp("owner-lock@example.com");
  const s = (await signIn("owner-lock@example.com", PASSWORD))!;
  assert.ok("challenge" in s);
  const guesses = await Promise.all(Array.from({ length: 12 }, () => completeSignIn(s.challenge, { code: "000000" })));
  assert.equal(guesses.filter((x) => x === "wrong").length, MAX_WRONG_CODES);
  assert.equal(await completeSignIn(s.challenge, { backupCode: backup[0] }), "locked");
});

test("admin reset: audited, sessions end, set up again; agents and firms cannot", async () => {
  const firm = await newOwner("owner-reset@example.com");
  const { token } = await setUp("owner-reset@example.com");
  const m = members(firm.id).find((x) => x.email === "owner-reset@example.com")!;
  assert.equal(m.twoFactor, true);
  const call = (auth: string) => adminReset(as(auth), { params: Promise.resolve({ id: firm.id, memberId: m.id }) });
  assert.equal((await call(token)).status, 401);
  assert.equal((await call("dev-agent-token")).status, 403);
  assert.equal((await adminMembers(new Request("http://x/", { headers: { authorization: "Bearer dev-agent-token" } }), { params: Promise.resolve({ id: firm.id }) })).status, 403);
  assert.equal(await resetMemberTwoFactor("another-firm", m.id, "t"), false);
  assert.equal((await call("dev-token")).status, 200);
  assert.equal(await requirePractice(as(token)), null);
  const s = (await signIn("owner-reset@example.com", PASSWORD))!;
  assert.ok("token" in s && s.enrol);
  assert.ok((await store.activity({ attorneyId: firm.id }, 20)).some((e) => e.action === "practice.two_factor_reset" && e.detail.memberId === m.id));
});

test("admins must have it; agents need not; a one-time password comes first", () => {
  assert.equal(staffSetupNeeded({ role: "admin" }), "two_factor_required");
  assert.equal(staffSetupNeeded({ role: "admin", twoFactorEnabled: true }), null);
  assert.equal(staffSetupNeeded({ role: "agent" }), null);
  assert.equal(staffSetupNeeded({ role: "admin", mustChangePassword: true }), "password_change_required");
});

test("staff (Better Auth): password gives no session once enrolled; code or one-time backup code does", async () => {
  const db: Record<string, Record<string, unknown>[]> = { user: [], session: [], account: [], verification: [], twoFactor: [], rateLimit: [] };
  const enrolledIds: string[] = [];
  const auth = makeAuth({ allowSignUp: true, test: { database: memoryAdapter(db), onEnrolled: (id) => { enrolledIds.push(id); } } });
  const email = "fake-admin@example.com", password = "a-long-fake-password";
  await auth.api.signUpEmail({ body: { email, password, name: "FAKE Admin" } });
  const jar = new Map<string, string>();
  const post = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
    const res = await auth.handler(new Request(`http://localhost:3220/api/auth${path}`, { method: "POST", body: JSON.stringify(body),
      headers: { "content-type": "application/json", origin: "http://localhost:3220", cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), ...headers } }));
    for (const c of res.headers.getSetCookie()) { const [k, ...v] = c.split(";")[0].split("="); if (v.join("=")) jar.set(k, v.join("=")); else jar.delete(k); }
    return { status: res.status, token: res.headers.get("set-auth-token"), body: (await res.json().catch(() => ({}))) as Record<string, unknown> };
  };

  const first = await post("/sign-in/email", { email, password });
  const bearer = { authorization: `Bearer ${first.token}` };
  jar.clear();
  const on = await post("/two-factor/enable", { password }, bearer);
  assert.equal(on.status, 200);
  const secret = new TextDecoder().decode(base32.decode(new URL(on.body.totpURI as string).searchParams.get("secret")!));
  const backup = on.body.backupCodes as string[];
  assert.ok(!JSON.stringify(db.twoFactor).includes(secret) && !JSON.stringify(db.twoFactor).includes(backup[0])); // encrypted at rest
  assert.equal((await post("/two-factor/verify-totp", { code: await createOTP(secret).totp() }, bearer)).status, 200);
  assert.equal(db.user[0].twoFactorEnabled, true);
  assert.equal(enrolledIds.length, 1);

  for (const path of ["/two-factor/disable", "/two-factor/get-totp-uri", "/two-factor/send-otp", "/two-factor/verify-otp"]) assert.equal((await post(path, { password }, bearer)).status, 404, path);

  const passwordOnly = async () => {
    jar.clear(); db.session.length = 0;
    const r = await post("/sign-in/email", { email, password });
    assert.equal(r.body.twoFactorRedirect, true);
    assert.equal(db.session.length, 0); // the password alone opens nothing
  };
  await passwordOnly();
  assert.equal((await post("/two-factor/verify-totp", { code: "000000" })).status, 401);
  const ok = await post("/two-factor/verify-totp", { code: await createOTP(secret).totp(), trustDevice: true });
  assert.ok(ok.status === 200 && ok.token);
  // "Trust this device" is ignored: the next sign-in asks again, even keeping every cookie.
  assert.equal((await post("/sign-in/email", { email, password })).body.twoFactorRedirect, true);

  await passwordOnly();
  assert.equal((await post("/two-factor/verify-backup-code", { code: backup[0] })).status, 200);
  await passwordOnly();
  assert.equal((await post("/two-factor/verify-backup-code", { code: backup[0] })).status, 401);

  // Account lockout across fresh sign-ins.
  let locked = false;
  for (let i = 0; i < 15 && !locked; i++) { await passwordOnly(); locked = (await post("/two-factor/verify-totp", { code: "000000" })).status === 429; }
  assert.ok(locked);
});
