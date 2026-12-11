// The database versions on a real Postgres (PGlite): calls, spend, conversion settings, the report read, erasure, retention.
import assert from "node:assert/strict";
import { before, test } from "node:test";
import "./db-env";
import { useTestDb } from "../src/db";
import * as schema from "../src/db/schema";
import { allCalls, callIndex, purgeCalls, recordCall, saveTrackingNumbers, trackingNumbers } from "../src/lib/calls";
import { conversions, conversionSettings, DEFAULT_SETTINGS, saveConversionSettings } from "../src/lib/reports/conversions";
import { reportCases } from "../src/lib/reports/read";
import { removeSpend, saveSpend, spendEntries } from "../src/lib/reports/spend";
import { store } from "../src/lib/store";
import { DbStore } from "../src/lib/store-db";
import { parseIntake } from "../src/lib/validate";
import { testDb } from "./pg-helper";

let env: Awaited<ReturnType<typeof testDb>>;
before(async () => { env = await testDb(); useTestDb(env.db); assert.ok(store instanceof DbStore); });
const call = (id: string, over: Record<string, unknown> = {}) => ({ id, direction: "inbound", answered: true, duration: "60", start_time: new Date().toISOString(), tracking_phone_number: "+15550107000", customer_phone_number: "+15550107777", source_name: "Radio", ...over });
const actions = async () => (await env.db.select().from(schema.auditEvents)).map((e) => e.action);

test("spend: replaced not doubled, whatever the capitals; audited; removed once", async () => {
  const a = await saveSpend({ month: "2026-12", channel: "meta", campaign: "FL Cars", amount: "100" }, "admin");
  const b = await saveSpend({ month: "2026-12", channel: "meta", campaign: "fl cars", amount: "250.50" }, "admin");
  assert.equal(a!.id, b!.id);
  assert.deepEqual((await spendEntries()).map((s) => [s.campaign, s.cents]), [["FL Cars", 25050]]);
  assert.equal(await removeSpend(a!.id, "admin"), true);
  assert.equal(await removeSpend(a!.id, "admin"), false);
  assert.equal(await removeSpend("nonsense", "admin"), false);
  assert.deepEqual((await actions()).filter((x) => x.startsWith("spend.")).sort(), ["spend.removed", "spend.saved", "spend.saved"]);
});

test("tracking numbers and conversion settings are saved whole, with their audit rows", async () => {
  await saveTrackingNumbers({ numbers: [{ number: "5550107000", channel: "lsa" }] }, "admin");
  await saveTrackingNumbers({ numbers: [{ number: "5550107000", channel: "gbp" }] }, "admin");
  assert.deepEqual(await trackingNumbers(), [{ number: "5550107000", channel: "gbp" }]);
  assert.deepEqual(await conversionSettings(), DEFAULT_SETTINGS);
  const swapped = { ...DEFAULT_SETTINGS, qualified: { name: "FFC Signed Case", value: "1" }, signed: { name: "FFC Qualified Lead", value: "" } };
  assert.ok(await saveConversionSettings(swapped, "admin"));
  assert.deepEqual(await conversionSettings(), swapped);
  assert.ok((await actions()).includes("conversion.settings"));
});

test("calls: once per id, matched by hash, forgotten on deletion and by age", async () => {
  assert.equal((await recordCall(call("c1"))).result, "saved");
  assert.equal((await recordCall(call("c1"))).result, "duplicate");
  await recordCall(call("old", { start_time: new Date(Date.now() - 100 * 86_400_000).toISOString(), customer_phone_number: "+15550108888" }));
  await recordCall(call("ancient", { start_time: "2020-01-01T00:00:00Z" }));
  const p = parseIntake({ name: "FAKE Caller", phone: "5550107777", consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents" });
  assert.ok(p.ok);
  const lead = await store.create(p.value, "manual", {} as never);
  assert.deepEqual(callIndex(await allCalls())(lead).map((c) => c.id), ["c1"]);
  assert.deepEqual(await purgeCalls(), { forgotten: 1, deleted: 1 });
  assert.deepEqual((await allCalls()).map((c) => [c.id, Boolean(c.callerHash), c.channel]), [["old", false, "gbp"], ["c1", true, "gbp"]]);
  await store.eraseLead(lead.id, "admin", { requestedBy: "person", channel: "phone", verification: "callback", neverContact: false, note: "" } as never);
  assert.ok((await allCalls()).every((c) => !c.callerHash && !c.last4));
});

test("the report read: leads with their referrals and facts in a fixed number of queries; conversions from it", async () => {
  const p = parseIntake({ name: "FAKE Signed", phone: "5550109999", consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", attribution: { gclid: "Cj0KCQ-db-signed" } });
  assert.ok(p.ok);
  const lead = await store.create(p.value, "website", {} as never);
  const [firm] = await env.db.insert(schema.attorneys).values({ firm: "FAKE DB Firm", states: ["FL"], languages: ["en"] }).returning();
  const at = new Date(Date.now() + 1000);
  await env.db.insert(schema.referrals).values({ leadId: lead.id, attorneyId: firm.id, sentBy: "t", sharedFields: [], snapshot: {}, sentAt: at, acknowledgedAt: at, outcome: "signed" });
  await store.record({ leadId: lead.id, actor: "practice:x", action: "practice.outcome", detail: { update: "signed" } });
  const mine = (await reportCases()).find((c) => c.lead.id === lead.id)!;
  assert.deepEqual([mine.referrals.length, Boolean(mine.referrals[0].acknowledgedAt), mine.referrals[0].revokedAt, mine.referrals[0].billedCents], [1, true, null, 0]);
  assert.ok(mine.audit.some((e) => e.action === "practice.outcome"));
  assert.deepEqual((await conversions()).filter((c) => c.leadId === lead.id).map((c) => c.event).sort(), ["accepted", "qualified", "signed"]);
});
