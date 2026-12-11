// A database caps the staff lead list at 500. Jobs that must see everything do not use it: proven with more rows than that.
import assert from "node:assert/strict";
import { test } from "node:test";

Object.assign(process.env, { FFC_LEADS_DATABASE_URL: "postgres://test:test@localhost:1/test", FFC_IP_HASH_SALT: "test-salt-not-a-secret" });
/* eslint-disable @typescript-eslint/no-require-imports -- loaded after the environment is set */

test("the router's counts and the license tasks see all of 600 referrals", async () => {
  const { testDb } = require("./pg-helper") as typeof import("./pg-helper");
  const { useTestDb } = require("../src/db") as typeof import("../src/db");
  const { db } = await testDb();
  useTestDb(db);
  const schema = require("../src/db/schema") as typeof import("../src/db/schema");
  const { store } = require("../src/lib/store") as typeof import("../src/lib/store");
  const { referralsByFirm } = require("../src/lib/routing/router") as typeof import("../src/lib/routing/router");
  const { licenceTasks } = require("../src/lib/licence-tasks") as typeof import("../src/lib/licence-tasks");

  const [firm] = await db.insert(schema.attorneys).values({ firm: "FAKE Busy Firm", states: ["FL"], languages: ["en"] }).returning();
  await db.insert(schema.firmLicenses).values({ attorneyId: firm.id, state: "FL", holder: "FAKE", number: "1", verifiedOn: "2026-01-01", via: "test", verifiedBy: "t", reverifyBy: "2026-02-01" }); // past: every held lead is a task
  const made = await db.insert(schema.leads).values(Array.from({ length: 600 }, (_, i) => ({
    status: "sent_to_attorney" as const, name: `FAKE ${i}`, phone: `555${String(2000000 + i)}`, state: "FL",
    consentGiven: true, consentVersion: "v", consentText: "FAKE", consentAt: new Date(), consentIp: "", consentUserAgent: "", consentSourceUrl: "", sourceUrl: "", sourceChannel: "website", sourcePractice: "car-accidents",
  }))).returning({ id: schema.leads.id });
  await db.insert(schema.referrals).values(made.map((l) => ({ leadId: l.id, attorneyId: firm.id, sentBy: "t", sharedFields: [], snapshot: {} })));

  assert.equal((await store.list({})).length, 500); // the screen's list, capped
  assert.equal((await referralsByFirm()).get(firm.id)!.length, 600);
  assert.equal((await store.heldReferrals(firm.id)).length, 600);
  assert.equal((await licenceTasks()).length, 600);
  useTestDb(null);
});
