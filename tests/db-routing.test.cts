// Hours, caps and capacity with a database: the same warnings and score card as with sample data, read from Postgres.
import assert from "node:assert/strict";
import { test } from "node:test";

Object.assign(process.env, { FFC_LEADS_DATABASE_URL: "postgres://test:test@localhost:1/test", FFC_IP_HASH_SALT: "test-salt-not-a-secret" });
/* eslint-disable @typescript-eslint/no-require-imports -- loaded after the environment is set */

test("a saved schedule and capacity decide the warnings and the score card", async () => {
  const { testDb } = require("./pg-helper") as typeof import("./pg-helper");
  const { useTestDb } = require("../src/db") as typeof import("../src/db");
  const { db } = await testDb();
  useTestDb(db);
  const schema = require("../src/db/schema") as typeof import("../src/db/schema");
  const { manualWarnings } = require("../src/lib/routing/router") as typeof import("../src/lib/routing/router");
  const { firmCard, saveSchedule, scheduleFor } = require("../src/lib/routing/firm-card") as typeof import("../src/lib/routing/firm-card");
  const { store } = require("../src/lib/store") as typeof import("../src/lib/store");
  const { DEFAULT_SCHEDULE } = require("../src/lib/routing/schedule") as typeof import("../src/lib/routing/schedule");

  const [firm] = await db.insert(schema.attorneys).values({ firm: "FAKE Hours Firm", states: ["FL", "GA"], languages: ["en"] }).returning();
  await db.insert(schema.firmLicenses).values({ attorneyId: firm.id, state: "FL", holder: "FAKE", number: "1", verifiedOn: "2026-01-01", via: "test", verifiedBy: "t", reverifyBy: "2099-01-01" });
  assert.deepEqual(await manualWarnings(firm.id), []);

  const shut = { ...DEFAULT_SCHEDULE, always: false, days: Array(7).fill(null), dailyCap: 1 };
  await saveSchedule(firm.id, shut, "t");
  assert.deepEqual(await scheduleFor(firm.id), shut);
  const [lead] = await db.insert(schema.leads).values({
    status: "sent_to_attorney", name: "FAKE One", phone: "5550184000", state: "FL",
    consentGiven: true, consentVersion: "v", consentText: "FAKE", consentAt: new Date(), consentIp: "", consentUserAgent: "", consentSourceUrl: "", sourceUrl: "", sourceChannel: "website", sourcePractice: "car-accidents",
  }).returning();
  await db.insert(schema.referrals).values({ leadId: lead.id, attorneyId: firm.id, sentBy: "system:router", sharedFields: [], snapshot: {} });
  await db.insert(schema.firmSettings).values({ attorneyId: firm.id, capacity: 1 }).onConflictDoUpdate({ target: schema.firmSettings.attorneyId, set: { capacity: 1 } });
  assert.deepEqual((await manualWarnings(firm.id)).sort(), ["at_capacity", "daily_cap", "outside_hours"]);

  const card = await firmCard(firm.id);
  assert.deepEqual([card.month, card.noLicenseStates, Boolean(card.lastAssignedAt)], [1, ["GA"], true]);
  assert.ok(card.skippedBecause.length >= 3);
  assert.equal((await store.referralHistory(firm.id)).length, 1);
  assert.equal((await store.referralHistory("00000000-0000-4000-8000-000000000001")).length, 0);
  assert.ok((await store.activity({ attorneyId: firm.id }, 10)).some((e) => e.action === "firm.schedule_changed"));
  useTestDb(null);
});
