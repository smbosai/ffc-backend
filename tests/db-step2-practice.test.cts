// Step 2 on the database: the practice is set inside the same UPDATE as the other answers, only if still empty, and the
// audit rows commit with it. Runs on PGlite; the address below is never dialled.
import assert from "node:assert/strict";
import { test } from "node:test";
import { eq } from "drizzle-orm";

Object.assign(process.env, { FFC_LEADS_DATABASE_URL: "postgres://not-dialled", FFC_IP_HASH_SALT: "test-salt-not-a-secret", FFC_LEADS_AUTH_SECRET: "test-only-secret-test-only-secret-1234", FFC_LEADS_AUTH_URL: "http://localhost:3000" });
/* eslint-disable @typescript-eslint/no-require-imports -- loaded after the environment is set */

test("a lead with no practice takes the one step 2 names; a lead with a practice keeps it; the audit is complete", async () => {
  const { testDb } = require("./pg-helper") as typeof import("./pg-helper");
  const { useTestDb } = require("../src/db") as typeof import("../src/db");
  const schema = require("../src/db/schema") as typeof import("../src/db/schema");
  const { store } = require("../src/lib/store") as typeof import("../src/lib/store");
  const { parseIntake, parseAnswers } = require("../src/lib/validate") as typeof import("../src/lib/validate");
  const { db } = await testDb();
  useTestDb(db);

  const make = async (n: number, practice: string, type: string) => {
    const p = parseIntake({ name: `FAKE Step Two ${n}`, phone: `55501611${n}0`, consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: type, source: { url: "/", state: "FL", practice, lang: "en" } });
    assert.ok(p.ok);
    const key = crypto.randomUUID();
    return { key, id: (await store.create(p.value, "website", { ip: "", userAgent: "", key })).id };
  };
  const column = async (id: string) => (await db.select({ p: schema.leads.sourcePractice, t: schema.leads.accidentType }).from(schema.leads).where(eq(schema.leads.id, id)))[0];
  const updated = async (id: string) => (await db.select().from(schema.auditEvents).where(eq(schema.auditEvents.leadId, id))).filter((e) => e.action === "lead.updated").map((e) => (e.detail as { fields: string }).fields);

  const hero = await make(1, "", "");
  assert.deepEqual(await column(hero.id), { p: "", t: "" });
  const done = await store.completeIntake(hero.key, parseAnswers({ accidentType: "Truck Accidents", injured: "yes" }));
  assert.ok(typeof done === "object");
  assert.deepEqual(await column(hero.id), { p: "truck-accidents", t: "Truck Accidents" });
  assert.equal((await store.get(hero.id))!.source.practice, "truck-accidents");
  assert.deepEqual(await updated(hero.id), ["injured,accidentType,practice"]);
  // A second, different answer changes nothing (the practice is fixed now, the type was already filled).
  await store.completeIntake(hero.key, parseAnswers({ accidentType: "Dog Bites & Animal Attacks" }));
  assert.deepEqual(await column(hero.id), { p: "truck-accidents", t: "Truck Accidents" });

  const page = await make(2, "car-accidents", "Car Accidents");
  await store.completeIntake(page.key, parseAnswers({ accidentType: "Truck Accidents", injured: "yes" }));
  assert.deepEqual(await column(page.id), { p: "car-accidents", t: "Car Accidents" });
  assert.deepEqual(await updated(page.id), ["injured"]);

  // A label that is not one of our practices fills the type for staff to read and sets no practice.
  const odd = await make(3, "", "");
  await store.completeIntake(odd.key, parseAnswers({ accidentType: "Something else entirely" }));
  assert.deepEqual(await column(odd.id), { p: "", t: "Something else entirely" });

  // A firm was sent the lead after the first check and before the transaction: nothing is changed, the answer is refused.
  const today = new Date().toISOString().slice(0, 10);
  const { termsRepo } = require("../src/lib/repo/terms") as typeof import("../src/lib/repo/terms");
  const [firm] = await db.insert(schema.attorneys).values({ firm: "FAKE Race Firm", states: ["FL"], languages: ["en"] }).returning();
  await db.insert(schema.firmLicenses).values({ attorneyId: firm.id, state: "FL", holder: "FAKE", number: "1", verifiedOn: today, via: "test", verifiedBy: "t", reverifyBy: "2099-01-01" });
  const t = termsRepo(db as never, firm.id);
  await t.publish({ effectiveOn: today, leadFeeCents: 10000 }, "t");
  await t.accept(1, (await t.history())[0].textHash, { memberId: "m", name: "FAKE Owner", ip: "", userAgent: "" });
  const raced = await make(4, "", "");
  await db.update(schema.leads).set({ status: "qualified" }).where(eq(schema.leads.id, raced.id));
  const sent = await store.refer(raced.id, firm.id, "t", { fields: null, method: "portal", note: "" });
  assert.ok(typeof sent === "object", String(sent));
  // The first check still says "open" (as it would a moment before the referral): only the check inside the transaction can stop it.
  const real = store.referrals.bind(store);
  store.referrals = async () => [];
  try {
    assert.equal(await store.completeIntake(raced.key, parseAnswers({ accidentType: "Truck Accidents", injured: "yes" })), "closed");
  } finally { store.referrals = real; }
  assert.deepEqual(await column(raced.id), { p: "", t: "" });
  assert.equal((await store.get(raced.id))!.injured, "");
  assert.deepEqual(await updated(raced.id), []);

  // A deletion request lands after the first check has read the lead (the stub runs at that moment, then says "no referral"):
  // the erased lead is not written over.
  const gone = await make(5, "", "");
  store.referrals = async () => {
    await db.update(schema.leads).set({ erasure: { at: new Date().toISOString(), by: "t", channel: "email", verification: "t" } as never }).where(eq(schema.leads.id, gone.id));
    return [];
  };
  try {
    assert.equal(await store.completeIntake(gone.key, parseAnswers({ accidentType: "Truck Accidents", injured: "yes" })), "closed");
  } finally { store.referrals = real; }
  assert.deepEqual(await column(gone.id), { p: "", t: "" });
  assert.deepEqual(await updated(gone.id), []);

  // The same for the two-hour window running out between the first check and the write.
  const late = await make(6, "", "");
  store.referrals = async () => {
    await db.update(schema.leads).set({ createdAt: new Date(Date.now() - 3 * 3600_000) }).where(eq(schema.leads.id, late.id));
    return [];
  };
  try {
    assert.equal(await store.completeIntake(late.key, parseAnswers({ accidentType: "Truck Accidents" })), "closed");
  } finally { store.referrals = real; }
  assert.deepEqual(await column(late.id), { p: "", t: "" });
});
