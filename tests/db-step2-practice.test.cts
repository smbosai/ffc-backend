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
});
