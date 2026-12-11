// Firm sign-up with a database: invite, own password, profile, coverage request, approval with licenses, terms, and a
// later change of name waiting for an admin. Through the real routes, signed in as the admin and as the new owner.
import assert from "node:assert/strict";
import { test } from "node:test";

Object.assign(process.env, { FFC_LEADS_DATABASE_URL: "postgres://test:test@localhost:1/test", FFC_LEADS_AUTH_SECRET: "test-only-secret-test-only-secret-1234", FFC_LEADS_AUTH_URL: "http://localhost:3000", FFC_IP_HASH_SALT: "test-salt-not-a-secret" });
/* eslint-disable @typescript-eslint/no-require-imports -- loaded after the environment is set */

test("a new firm signs itself up and covers nothing until an admin approves with licenses", async () => {
  const { testDb } = require("./pg-helper") as typeof import("./pg-helper");
  const { useTestDb } = require("../src/db") as typeof import("../src/db");
  const { db } = await testDb();
  useTestDb(db);
  const schema = require("../src/db/schema") as typeof import("../src/db/schema");
  const { eq } = require("drizzle-orm") as typeof import("drizzle-orm");
  const { makeAuth, getAuth } = require("../src/lib/auth") as typeof import("../src/lib/auth");
  const { makeStaff } = require("../src/lib/staff") as typeof import("../src/lib/staff");
  const { acceptFirmInvite } = require("../src/lib/practice/db-invites") as typeof import("../src/lib/practice/db-invites");
  const { termsRepo } = require("../src/lib/repo/terms") as typeof import("../src/lib/repo/terms");
  const admin = require("../src/app/api/v1/onboarding/route") as typeof import("../src/app/api/v1/onboarding/route");
  const one = require("../src/app/api/v1/onboarding/[id]/route") as typeof import("../src/app/api/v1/onboarding/[id]/route");
  const mine = require("../src/app/api/v1/practice/onboarding/route") as typeof import("../src/app/api/v1/practice/onboarding/route");
  const password = "fake-password-for-tests-only";
  const as = (token: string, body?: unknown) => new Request("http://localhost:3000/x", { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const signIn = async (email: string) => {
    const token = (await getAuth().api.signInEmail({ body: { email, password }, returnHeaders: true })).headers.get("set-auth-token")!;
    await db.update(schema.user).set({ twoFactorEnabled: true }).where(eq(schema.user.email, email));
    return token;
  };
  await makeStaff((await makeAuth({ allowSignUp: true }).api.signUpEmail({ body: { email: "admin@example.com", name: "FAKE Admin", password } })).user.id, "admin");
  const boss = await signIn("admin@example.com");

  const made = await admin.POST(as(boss, { firm: "FAKE New Firm", name: "FAKE Owner", email: "owner@example.com" }));
  assert.equal(made.status, 201);
  const { attorneyId, token, mail } = await made.json();
  assert.equal(mail, "off"); // no mail provider in tests, so the admin passes the link on
  assert.equal((await admin.POST(as(boss, { firm: "FAKE Again", name: "A", email: "admin@example.com" }))).status, 409);
  assert.equal(await acceptFirmInvite(token, password), "ok");
  const owner = await signIn("owner@example.com");
  const state = async () => (await (await mine.GET(as(owner))).json()).onboarding;
  const firm = async () => (await db.select().from(schema.attorneys).where(eq(schema.attorneys.id, attorneyId)))[0];
  assert.equal((await mine.GET(as(boss))).status, 401); // a staff session is not a firm session

  assert.equal((await mine.POST(as(owner, { step: "profile", firm: "FAKE New Firm LLP", contactName: "FAKE Owner", phone: "5550186000", email: "admin@example.com" }))).status, 200); // office address: no lookup
  assert.equal((await mine.POST(as(owner, { step: "coverage", states: ["FL"], accidentTypes: [], allAccidentTypes: true, languages: ["en"] }))).status, 200);
  assert.deepEqual((await firm()).states, []); // asking changes nothing

  const decide = (body: object) => one.POST(as(boss, body), { params: Promise.resolve({ id: attorneyId }) });
  const requestedAt = (await state()).request.requestedAt;
  const license = { state: "FL", holder: "FAKE Owner", number: "FAKE-1", verifiedOn: new Date().toISOString().slice(0, 10), via: "test" };
  assert.equal((await decide({ approve: true, requestedAt })).status, 422); // no license
  assert.equal((await decide({ approve: true, requestedAt: "2020-01-01T00:00:00.000Z", licences: [license] })).status, 409);
  assert.deepEqual([(await firm()).states, (await db.select().from(schema.firmLicenses)).length], [[], 0]);
  assert.equal((await decide({ approve: true, requestedAt, licences: [license] })).status, 200);
  assert.equal((await decide({ approve: true, requestedAt, licences: [license] })).status, 404); // once
  assert.deepEqual([(await firm()).states, (await db.select().from(schema.firmLicenses)).length], [["FL"], 1]);
  assert.equal((await mine.POST(as(owner, { step: "coverage", states: ["GA"], accidentTypes: [], allAccidentTypes: true, languages: ["en"] }))).status, 409);

  // Approved but no terms yet: still signing up, and listed for the admin.
  const listed = async () => (await (await admin.GET(as(boss))).json()).firms as { attorneyId: string }[];
  assert.deepEqual([(await state()).done, (await listed()).length], [false, 1]);
  const terms = termsRepo(db as never, attorneyId);
  await terms.publish({ effectiveOn: new Date().toISOString().slice(0, 10), leadFeeCents: 10000 }, "t");
  await terms.accept(1, (await terms.history())[0].textHash, { memberId: "m", name: "FAKE Owner", ip: "", userAgent: "" });
  assert.deepEqual([(await state()).done, (await listed()).length], [true, 0]);

  // A new name or contact after approval waits for an admin; the approved one stays live.
  await mine.POST(as(owner, { step: "profile", firm: "FAKE Renamed", contactName: "FAKE Owner", phone: "5550186000", email: "office@example.com" }));
  assert.equal((await firm()).firm, "FAKE New Firm LLP");
  const asked = (await state()).profileChange.requestedAt;
  assert.equal((await listed()).length, 1);
  assert.equal((await decide({ profile: true, approve: true, requestedAt: asked })).status, 200);
  assert.deepEqual([(await firm()).firm, (await state()).profileChange], ["FAKE Renamed", null]);
  useTestDb(null);
});
