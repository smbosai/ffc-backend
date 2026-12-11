// With a database: the match list and the send answer from one rule, so a firm is offered only if it can be sent.
import assert from "node:assert/strict";
import { test } from "node:test";

Object.assign(process.env, { FFC_LEADS_DATABASE_URL: "postgres://test:test@localhost:1/test", FFC_IP_HASH_SALT: "test-salt-not-a-secret", FFC_LEADS_AUTH_SECRET: "test-only-secret-test-only-secret-1234", FFC_LEADS_AUTH_URL: "http://localhost:3000" });
/* eslint-disable @typescript-eslint/no-require-imports -- loaded after the environment is set */

test("every firm on the match list can be sent, every blocked one is refused for the reason shown", async () => {
  const { testDb } = require("./pg-helper") as typeof import("./pg-helper");
  const { useTestDb } = require("../src/db") as typeof import("../src/db");
  const { db } = await testDb();
  useTestDb(db);
  const schema = require("../src/db/schema") as typeof import("../src/db/schema");
  const { eq } = require("drizzle-orm") as typeof import("drizzle-orm");
  const { termsRepo } = require("../src/lib/repo/terms") as typeof import("../src/lib/repo/terms");
  const { firmRepo } = require("../src/lib/repo/firm") as typeof import("../src/lib/repo/firm");
  const { store } = require("../src/lib/store") as typeof import("../src/lib/store");
  const { parseIntake } = require("../src/lib/validate") as typeof import("../src/lib/validate");
  const matches = require("../src/app/api/v1/leads/[id]/matches/route") as typeof import("../src/app/api/v1/leads/[id]/matches/route");
  const attorneys = require("../src/app/api/v1/attorneys/route") as typeof import("../src/app/api/v1/attorneys/route");
  const { makeAuth, getAuth } = require("../src/lib/auth") as typeof import("../src/lib/auth");
  const { makeStaff } = require("../src/lib/staff") as typeof import("../src/lib/staff");
  const email = "admin@example.com", password = "fake-password-for-tests-only";
  await makeStaff((await makeAuth({ allowSignUp: true }).api.signUpEmail({ body: { email, name: "FAKE Admin", password } })).user.id, "admin");
  const token = (await getAuth().api.signInEmail({ body: { email, password }, returnHeaders: true })).headers.get("set-auth-token")!;
  await db.update(schema.user).set({ twoFactorEnabled: true }).where(eq(schema.user.email, email));
  const as = () => new Request("http://localhost:3000/x", { headers: { authorization: `Bearer ${token}` } });
  const today = new Date().toISOString().slice(0, 10);
  const d = db as unknown as import("../src/lib/repo/firm").Db;

  async function firm(name: string, o: { license?: boolean; accept?: boolean; active?: boolean; states?: string[] } = {}) {
    const [a] = await db.insert(schema.attorneys).values({ firm: name, states: o.states ?? ["FL"], languages: ["en"], active: o.active ?? true }).returning();
    if (o.license !== false) await db.insert(schema.firmLicenses).values({ attorneyId: a.id, state: "FL", holder: "FAKE", number: "1", verifiedOn: today, via: "test", verifiedBy: "t", reverifyBy: "2099-01-01" });
    const t = termsRepo(d, a.id);
    assert.equal(await t.publish({ effectiveOn: today, leadFeeCents: 10000 }, "t"), 1);
    if (o.accept !== false) assert.equal(await t.accept(1, (await t.history())[0].textHash, { memberId: "m", name: "FAKE Owner", ip: "", userAgent: "" }), "ok");
    return a.id;
  }
  const ok = await firm("FAKE Ready");
  const noTerms = await firm("FAKE No Terms", { accept: false });
  const noLicense = await firm("FAKE No License", { license: false });
  const paused = await firm("FAKE Paused");
  await firmRepo(d, paused).setPause({ by: "ffc", who: "t", at: new Date().toISOString(), reason: "test", note: "", until: "" }, "t");
  await firm("FAKE Elsewhere", { states: ["GA"] });
  await firm("FAKE Off", { active: false });

  let phone = 5550185000;
  async function lead() {
    const p = parseIntake({ name: `FAKE Claimant ${++phone}`, phone: String(phone), consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", source: { state: "FL", lang: "en" } });
    assert.ok(p.ok);
    const l = await store.create(p.value, "website", { ip: "", userAgent: "" });
    await db.update(schema.leads).set({ status: "qualified" }).where(eq(schema.leads.id, l.id));
    return l.id;
  }
  const list = async (id: string) => (await matches.GET(as(), { params: Promise.resolve({ id }) })).json();
  const first = await lead();
  const shown = await list(first);
  assert.deepEqual(shown.attorneys.map((a: { id: string }) => a.id), [ok]);
  assert.deepEqual(Object.fromEntries(shown.blocked.map((b: { firm: string; why: string }) => [b.firm, b.why])),
    { "FAKE No Terms": "Terms not accepted", "FAKE No License": "No license for this state", "FAKE Paused": "Paused" });
  const send = async (leadId: string, firmId: string) => store.refer(leadId, firmId, "t", { fields: null, method: "portal", note: "" });
  assert.deepEqual([await send(first, noTerms), await send(first, noLicense), await send(first, paused)], ["no_terms", "no_license", "paused"]);
  assert.equal(typeof (await send(first, ok)), "object");

  // A number that asked to stop is offered to nobody, exactly as sending refuses it.
  const stopped = await lead();
  const { dncHash } = require("../src/lib/consent-proof") as typeof import("../src/lib/consent-proof");
  await db.insert(schema.doNotContact).values({ numberHash: dncHash(String(phone)), stoppedAt: new Date(), stoppedBy: "t" });
  assert.deepEqual((await list(stopped)).attorneys, []);
  assert.equal(await send(stopped, ok), "do_not_contact");

  assert.deepEqual((await (await attorneys.GET(as())).json()).noTerms, [noTerms]);
  useTestDb(null);
});
