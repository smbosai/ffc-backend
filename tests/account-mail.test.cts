// Account emails: staff password links (real Better Auth on Postgres), new-device notices, firm invites and two-step
// reset notices. The email service is a stub; nothing leaves the machine.
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq, like } from "drizzle-orm";
import { useTestDb } from "../src/db";
import * as schema from "../src/db/schema";
import { getAuth } from "../src/lib/auth";
import { createStaff, emailPasswordLink, resetPassword, tellTwoFactorReset } from "../src/lib/staff";
import { POST as onboard } from "../src/app/api/v1/onboarding/route";
import { POST as accept } from "../src/app/api/v1/practice/invites/accept/route";
import { POST as resetMember } from "../src/app/api/v1/attorneys/[id]/members/[memberId]/reset-two-factor/route";
import { testDb } from "./pg-helper";
import { noteSignIn } from "../src/lib/new-device";
import { completeSignIn, signIn } from "../src/lib/practice/store";
import { backup, firmSignIn } from "./practice-helper";

process.env.FFC_LEADS_AUTH_SECRET = "fake-auth-secret-for-tests-only-0123456789";
process.env.FFC_LEADS_AUTH_URL = "https://app.test/";

const mails: { to: string; subject: string; text: string }[] = [];
const logs: string[] = [];
let refuse = false;
globalThis.fetch = (async (url: string, init: RequestInit) => {
  assert.equal(String(url), "https://api.mailgun.net/v3/send.faultfreeclaims.com/messages");
  if (refuse) return new Response("no", { status: 500 });
  mails.push(Object.fromEntries(init.body as URLSearchParams) as (typeof mails)[number]);
  return Response.json({ id: "m" });
}) as typeof fetch;
for (const k of ["log", "error", "warn", "info"] as const) console[k] = (...a: unknown[]) => void logs.push(a.map(String).join(" "));

const mailOn = (on: boolean) => {
  if (on) { process.env.MAILGUN_API_KEY = "mg_fake"; process.env.FFC_ACCOUNT_EMAIL_FROM = "accounts@example.com"; }
  else delete process.env.FFC_ACCOUNT_EMAIL_FROM;
};
const tokenIn = (text: string) => /#(\S+)/.exec(text)![1];
const CHROME = "Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36", PHONE = "Mozilla/5.0 (iPhone) Version/17.0 Safari/604.1";

test("staff: an emailed link sets the password once; off or failed, nothing is left behind", async () => {
  const { db } = await testDb();
  useTestDb(db);
  const auth = getAuth();
  const call = (path: string, body: unknown) => auth.handler(new Request(`https://app.test/api/auth${path}`, { method: "POST", headers: { "content-type": "application/json", origin: "https://app.test" }, body: JSON.stringify(body) }));
  const links = () => db.select().from(schema.verification).where(like(schema.verification.identifier, "reset-password:%"));
  const signIn = (password: string, ua: string) => auth.api.signInEmail({ body: { email: "new.agent@example.com", password }, headers: new Headers({ "user-agent": ua }) });

  const made = await createStaff({ email: "new.agent@example.com", name: "FAKE Agent", role: "agent" }, "admin-1");
  assert.ok(made.ok);
  mailOn(false);
  assert.equal(await emailPasswordLink(made.id, "invite"), "off");
  mailOn(true);
  refuse = true;
  assert.equal(await emailPasswordLink(made.id, "invite"), "failed");
  refuse = false;
  assert.equal((await links()).length, 0);
  assert.equal(mails.length, 0);

  assert.equal(await emailPasswordLink(made.id, "invite"), "sent");
  assert.deepEqual([mails[0].to, mails[0].subject], ["new.agent@example.com", "Set your FaultFreeClaims password"]);
  assert.match(mails[0].text, /https:\/\/app\.test\/account\/reset#/);
  const token = tokenIn(mails[0].text);
  const [row] = await links();
  assert.ok(Math.abs(row.expiresAt.getTime() - Date.now() - 3600_000) < 60_000); // one hour
  assert.equal((await call("/reset-password", { token, newPassword: "short" })).status, 400);
  // Whoever was signed in before the reset is signed out by it.
  await db.insert(schema.session).values({ id: "old-session", userId: made.id, token: "old-session-token", expiresAt: new Date(Date.now() + 3600_000), updatedAt: new Date() });
  assert.equal((await call("/reset-password", { token, newPassword: "a-long-new-password-1" })).status, 200);
  assert.deepEqual(await db.select().from(schema.session).where(eq(schema.session.userId, made.id)), []);
  assert.equal((await call("/reset-password", { token, newPassword: "a-long-new-password-2" })).status, 400); // once
  const [u] = await db.select().from(schema.user).where(eq(schema.user.id, made.id));
  assert.equal(u.mustChangePassword, false);
  await assert.rejects(signIn(made.tempPassword, CHROME));

  // An expired link does nothing; a new admin action withdraws the old link.
  await emailPasswordLink(made.id, "reset");
  const old = tokenIn(mails.at(-1)!.text);
  await emailPasswordLink(made.id, "reset");
  assert.equal((await call("/reset-password", { token: old, newPassword: "a-long-new-password-3" })).status, 400);
  await db.update(schema.verification).set({ expiresAt: new Date(Date.now() - 1000) }).where(like(schema.verification.identifier, "reset-password:%"));
  assert.equal((await call("/reset-password", { token: tokenIn(mails.at(-1)!.text), newPassword: "a-long-new-password-4" })).status, 400);
  await emailPasswordLink(made.id, "reset");
  await resetPassword(made.id, "admin-1");
  assert.equal((await links()).length, 0);
  // Nobody can ask for a link from outside.
  assert.equal((await call("/request-password-reset", { email: "new.agent@example.com" })).status, 404);

  // New device: the first sign-in is noted, a repeat is silent, another browser and system sends a notice.
  const temp = (await resetPassword(made.id, "admin-1"))!;
  const before = mails.length;
  await signIn(temp, CHROME);
  await signIn(temp, CHROME);
  assert.equal(mails.length, before);
  await signIn(temp, PHONE);
  assert.deepEqual([mails.length, mails.at(-1)!.subject], [before + 1, "New sign-in to your FaultFreeClaims account"]);
  assert.match(mails.at(-1)!.text, /iPhone|Safari/);
  const seen = await db.select().from(schema.auditEvents).where(and(eq(schema.auditEvents.action, "account.signin_device"), eq(schema.auditEvents.actor, made.id)));
  assert.equal(seen.length, 2);

  // Two-step on: the password step alone is not a sign-in; a verified code is.
  await db.update(schema.user).set({ twoFactorEnabled: true }).where(eq(schema.user.id, made.id));
  const count = mails.length, MAC = "Mozilla/5.0 (Macintosh) Firefox/131.0";
  await noteSignIn(made.id, MAC, "/sign-in/email");
  assert.equal(mails.length, count);
  await noteSignIn(made.id, MAC, "/two-factor/verify-totp");
  assert.equal(mails.length, count + 1);
  assert.equal(await tellTwoFactorReset(made.id), "sent");
  assert.equal(mails.at(-1)!.subject, "Your two-step sign-in was reset");
  assert.doesNotMatch(logs.join("\n"), new RegExp(`${token}|re_fake|a-long-new-password|${temp}`));
  useTestDb(null);
});

test("firm invites go by email without showing the link; off or failed, the admin gets it with the reason", async () => {
  const admin = (body: unknown) => new Request("http://x/", { method: "POST", headers: { authorization: "Bearer dev-token", "content-type": "application/json" }, body: JSON.stringify(body) });
  const invite = async (n: number) => (await onboard(admin({ firm: `FAKE Mail Firm ${n}`, email: `owner.mail${n}@example.com`, name: "FAKE Owner" }))).json();

  mailOn(true);
  const sent = await invite(1);
  assert.deepEqual([sent.mail, "token" in sent], ["sent", false]);
  assert.equal(mails.at(-1)!.to, "owner.mail1@example.com");
  assert.doesNotMatch(mails.at(-1)!.text, /FAKE/); // nothing anyone typed
  const ok = await accept(new Request("http://x/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: tokenIn(mails.at(-1)!.text), password: "a-long-firm-password" }) }));
  assert.equal(ok.status, 201);

  refuse = true;
  const failed = await invite(2);
  assert.deepEqual([failed.mail, typeof failed.token], ["failed", "string"]);
  refuse = false;
  mailOn(false);
  const off = await invite(3);
  assert.deepEqual([off.mail, typeof off.token], ["off", "string"]);

  // Two-step reset: the person is told, or the admin is told that they were not.
  mailOn(true);
  const reset = async () => (await resetMember(admin({}), { params: Promise.resolve({ id: "sample-attorney-1", memberId: "sample-member-owner1" }) } as never)).json();
  const r = await reset();
  if (r.ok) assert.deepEqual([r.mail, mails.at(-1)!.to], ["sent", "owner1@example.com"]);
  else assert.fail(`reset: ${r.error}`);
  mailOn(false);
  assert.equal((await reset()).mail, "off");
});

test("a firm person signing in from another device is emailed; the first device and repeats are not", async () => {
  mailOn(true);
  const email = "owner.mail1@example.com", before = mails.length; // the owner who accepted above
  const first = await firmSignIn(email, "a-long-firm-password"); // sets up two-step: no user agent given
  assert.ok(first);
  const from = async (userAgent: string, i: number) => {
    const s = await signIn(email, "a-long-firm-password");
    assert.ok(s && "challenge" in s);
    assert.ok(typeof (await completeSignIn(s.challenge, { backupCode: backup(email, i) }, undefined, userAgent)) === "object");
  };
  await from("", 0);
  assert.equal(mails.length, before);
  await from(PHONE, 1);
  await from(PHONE, 2);
  assert.deepEqual(mails.slice(before).map((m) => [m.to, m.subject]), [[email, "New sign-in to your FaultFreeClaims account"]]);
});
