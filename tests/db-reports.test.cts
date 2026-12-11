// The database versions on a real Postgres (PGlite): calls, spend, conversion settings, the report read, erasure, retention.
import { eq } from "drizzle-orm";
import assert from "node:assert/strict";
import { before, test } from "node:test";
import "./db-env";
import { useTestDb } from "../src/db";
import * as schema from "../src/db/schema";
import { allCalls, callIndex, purgeCalls, recordCall, saveTrackingNumbers, trackingNumbers } from "../src/lib/calls";
import { conversions, conversionSettings, DEFAULT_SETTINGS, saveConversionSettings } from "../src/lib/reports/conversions";
import { gapReport } from "../src/lib/routing/gaps";
import { clickCases, leadContacts, reportCases } from "../src/lib/reports/read";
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
  const [sentTo] = await env.db.insert(schema.referrals).values({ leadId: lead.id, attorneyId: firm.id, sentBy: "t", sharedFields: [], snapshot: {}, sentAt: at, acknowledgedAt: at, outcome: "signed" }).returning();
  await store.record({ leadId: lead.id, actor: "practice:x", action: "practice.outcome", detail: { update: "signed" } });
  const mine = (await reportCases()).find((c) => c.lead.id === lead.id)!;
  assert.deepEqual([mine.referrals.length, Boolean(mine.referrals[0].acknowledgedAt), mine.referrals[0].revokedAt, mine.referrals[0].billedCents], [1, true, null, 0]);
  // Money is the ledger's: fees less credits, void rows left out.
  const money = { attorneyId: firm.id, referralId: sentTo.id, leadId: lead.id, termsVersion: 1 };
  await env.db.insert(schema.charges).values([{ ...money, type: "lead_fee", amountCents: 50_000 }, { ...money, type: "credit", amountCents: -20_000 }, { ...money, type: "adjustment", adjusts: "lead_fee", amountCents: -7_000, status: "void" }]);
  assert.equal((await reportCases()).find((c) => c.lead.id === lead.id)!.referrals[0].billedCents, 30_000);
  assert.ok(mine.audit.some((e) => e.action === "practice.outcome"));
  assert.deepEqual((await conversions()).filter((c) => c.leadId === lead.id).map((c) => c.event).sort(), ["accepted", "qualified", "signed"]);
});

test("past the inbox's 500: reports, the export and call matching still see every lead", async () => {
  const day = 86_400_000;
  const row = (i: number, over: Partial<typeof schema.leads.$inferInsert> = {}) => ({
    createdAt: new Date(Date.now() - 40 * day + i * 1000), name: `FAKE Bulk ${i}`, phone: `556${String(i).padStart(7, "0")}`, email: "", language: "en" as const, accidentType: "Car Accidents", state: "FL", city: "", bestTime: "" as const,
    where: "", description: "", consentGiven: true, consentVersion: "2026-12-v1", consentText: "x", consentIp: "", consentUserAgent: "", consentAt: new Date(), consentSourceUrl: "", sourceUrl: "", sourceChannel: "website" as const, sourcePractice: "", utm: {}, ...over,
  });
  const before = (await reportCases()).length;
  const proof = (await reportCases()).find((c) => c.lead.name === "FAKE Signed")!.lead.consentProofs!;
  // The OLDEST of 1,100 is the one with a click: the first to fall off a newest-500 list.
  const [oldest] = await env.db.insert(schema.leads).values(row(0, { clickIds: { gclid: "Cj0KCQ-db-oldest" }, consentProofs: proof, status: "qualified" })).returning();
  for (let i = 1; i < 1100; i += 200) await env.db.insert(schema.leads).values(Array.from({ length: Math.min(200, 1100 - i) }, (_, k) => row(i + k)));
  await env.db.insert(schema.auditEvents).values({ leadId: oldest.id, actor: "staff", action: "lead.status_changed", detail: { from: "new", to: "qualified" } });

  const all = await reportCases();
  assert.equal(all.length, before + 1100);
  assert.equal((await store.list({})).length, 500); // the cap the reports must not inherit
  assert.equal(all.find((c) => c.lead.id === oldest.id)!.audit.length, 1);
  assert.equal((await reportCases(new Date(Date.now() - 41 * day).toISOString())).length, before + 1100);
  assert.equal((await leadContacts()).length, before + 1100);
  assert.deepEqual((await conversions()).filter((c) => c.leadId === oldest.id).map((c) => c.event), ["qualified"]);
  const candidates = await clickCases();
  assert.ok(candidates.length < 10 && candidates.some((c) => c.lead.id === oldest.id)); // only people with a click

  // One of their other requests, with no click of its own, still rules them out.
  await env.db.insert(schema.leads).values(row(5000, { duplicateOf: oldest.id, consentProofs: [] }));
  assert.deepEqual((await conversions()).filter((c) => c.leadId === oldest.id), []);
});

test("past 500 rows: the staff list pages with a true total, coverage gaps see every lead, TEST leads are in nothing", async () => {
  const day = 86_400_000;
  const base = (await store.page({})).total;
  const row = (i: number, over: Partial<typeof schema.leads.$inferInsert> = {}) => ({
    createdAt: new Date(Date.now() - 5 * day - i * 1000), name: `FAKE Page ${i}`, phone: `557${String(i).padStart(7, "0")}`, email: "", language: "en" as const, accidentType: "Car Accidents", state: "MS", city: "", bestTime: "" as const,
    where: "", description: "", consentGiven: true, consentVersion: "2026-12-v1", consentText: "x", consentIp: "", consentUserAgent: "", consentAt: new Date(), consentSourceUrl: "", sourceUrl: "", sourceChannel: "website" as const, sourcePractice: "car-accidents", utm: {}, ...over,
  });
  for (let i = 0; i < 620; i += 200) await env.db.insert(schema.leads).values(Array.from({ length: Math.min(200, 620 - i) }, (_, k) => row(i + k)));
  // The same instant on many rows must not skip or repeat one across a page edge.
  await env.db.insert(schema.leads).values(Array.from({ length: 40 }, (_, k) => row(900 + k, { createdAt: new Date(Date.now() - 6 * day) })));

  const seen = new Set<string>();
  let after: string | undefined, pages = 0;
  for (;;) {
    const p = await store.page({}, after);
    assert.equal(p.total, base + 660);
    for (const l of p.leads) { assert.ok(!seen.has(l.id)); seen.add(l.id); }
    pages++;
    if (!p.next) break;
    after = p.next;
  }
  assert.deepEqual([seen.size, pages > 1], [base + 660, true]);
  assert.equal((await store.page({ state: "MS" })).total, 660);
  assert.equal((await gapReport()).groups.find((g) => g.state === "MS")?.total, 660);

  // A go-live check: qualified, with a click and a number that would match a call.
  const [t] = await env.db.insert(schema.leads).values(row(5000, { createdAt: new Date(), status: "qualified", utm: { ffc_test: "yes" } as never, clickIds: { gclid: "Cj0KCQ-test-lead" } })).returning();
  await env.db.insert(schema.auditEvents).values({ leadId: t.id, actor: "staff", action: "lead.status_changed", detail: { from: "new", to: "qualified" } });
  for (const ids of [await reportCases(), await clickCases()]) assert.ok(!ids.some((c) => c.lead.id === t.id));
  assert.ok(!(await leadContacts()).some((l) => l.id === t.id));
  assert.ok(!(await conversions()).some((c) => c.leadId === t.id));
  assert.ok(!(await store.everyLead("")).some((l) => l.id === t.id));
  assert.equal((await store.page({})).total, base + 660);
  assert.equal((await store.page({ includeTest: true })).total, base + 661); // the inbox alone shows it
  assert.equal(await store.refer(t.id, "00000000-0000-4000-8000-000000000000", "t", { fields: null, method: "portal", note: "" }), "test_lead");
});

test("coverage gaps: turned down by all is read from the database, and a take-back that was our doing does not count", async () => {
  const [firm] = await env.db.insert(schema.attorneys).values({ firm: "FAKE Declining Firm", states: ["GA"], languages: ["en"] }).returning();
  const send = async (phone: string, excused: boolean) => {
    const p = parseIntake({ name: "FAKE Turned", phone, consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", attribution: {} });
    assert.ok(p.ok);
    const l = await store.create(p.value, "website", {} as never);
    await env.db.update(schema.leads).set({ state: "GA" }).where(eq(schema.leads.id, l.id));
    await env.db.insert(schema.referrals).values({ leadId: l.id, attorneyId: firm.id, sentBy: "t", sharedFields: [], snapshot: {}, outcome: "declined", revokedAt: new Date(), excused });
  };
  await send("5550142001", false);
  await send("5550142002", true);
  const g = (await gapReport()).groups.find((x) => x.state === "GA")!;
  assert.deepEqual([g.total, g.turnedDown], [2, 1]);
});
