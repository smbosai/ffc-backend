// The router with a database: nothing is sent to a firm while automatic assignment is off; its records, holds, warm
// calls and rotation live in Postgres. The assigning behaviour is exercised through the tests-only switch.
import assert from "node:assert/strict";
import { test } from "node:test";

Object.assign(process.env, { FFC_LEADS_DATABASE_URL: "postgres://test:test@localhost:1/test", FFC_IP_HASH_SALT: "test-salt-not-a-secret", FFC_LEADS_AUTH_SECRET: "test-only-secret-test-only-secret-1234", FFC_LEADS_AUTH_URL: "http://localhost:3000" });
/* eslint-disable @typescript-eslint/no-require-imports -- loaded after the environment is set */

test("off: queued for staff; on: firms take turns, a closed firm is held for, with a warm call", async () => {
  const { testDb } = require("./pg-helper") as typeof import("./pg-helper");
  const { useTestDb } = require("../src/db") as typeof import("../src/db");
  const { pg, db } = await testDb();
  useTestDb(db);
  const schema = require("../src/db/schema") as typeof import("../src/db/schema");
  const { eq } = require("drizzle-orm") as typeof import("drizzle-orm");
  const router = require("../src/lib/routing/router") as typeof import("../src/lib/routing/router");
  const { book } = require("../src/lib/routing/book") as typeof import("../src/lib/routing/book");
  const { warmCalls, warmCallDone } = require("../src/lib/routing/warm-calls") as typeof import("../src/lib/routing/warm-calls");
  const { saveSchedule } = require("../src/lib/routing/firm-card") as typeof import("../src/lib/routing/firm-card");
  const { DEFAULT_SCHEDULE } = require("../src/lib/routing/schedule") as typeof import("../src/lib/routing/schedule");
  const { termsRepo } = require("../src/lib/repo/terms") as typeof import("../src/lib/repo/terms");
  const { store } = require("../src/lib/store") as typeof import("../src/lib/store");
  const { parseIntake } = require("../src/lib/validate") as typeof import("../src/lib/validate");
  const { sampleLead } = require("../src/lib/routing/sample-leads") as typeof import("../src/lib/routing/sample-leads");
  const today = new Date().toISOString().slice(0, 10);

  async function firm(name: string) {
    const [a] = await db.insert(schema.attorneys).values({ firm: name, states: ["FL"], languages: ["en"] }).returning();
    await db.insert(schema.firmLicenses).values({ attorneyId: a.id, state: "FL", holder: "FAKE", number: "1", verifiedOn: today, via: "test", verifiedBy: "t", reverifyBy: "2099-01-01" });
    const t = termsRepo(db as never, a.id);
    await t.publish({ effectiveOn: today, leadFeeCents: 10000 }, "t");
    await t.accept(1, (await t.history())[0].textHash, { memberId: "m", name: "FAKE Owner", ip: "", userAgent: "" });
    return a.id;
  }
  let phone = 5550187000;
  async function lead() {
    const p = parseIntake({ ...sampleLead(0), phone: String(++phone), name: `FAKE Claimant ${phone}` }); // a car crash in FL that qualifies
    assert.ok(p.ok);
    return (await store.create(p.value, "website", { ip: "", userAgent: "" })).id;
  }
  const one = await firm("FAKE One"), two = await firm("FAKE Two");
  const sentTo = async (leadId: string) => (await db.select().from(schema.referrals).where(eq(schema.referrals.leadId, leadId))).map((r) => r.attorneyId);

  // Off (as shipped): even a direct call sends nothing, and the reason is on the record.
  assert.equal(router.autoAssignOn(), false);
  const first = await lead();
  const r = await router.processLead(first);
  assert.deepEqual([r?.outcome, r?.queue, await sentTo(first)], ["qualified", "auto_assign_off", []]);
  assert.equal((await book().get(first))?.queue, "auto_assign_off");

  // A license revoked on a lead sent by hand: it comes back to staff, and that is remembered. Nothing is re-sent.
  const manual = await lead();
  await db.update(schema.leads).set({ status: "qualified" }).where(eq(schema.leads.id, manual));
  const sent = await store.refer(manual, one, "t", { fields: null, method: "portal", note: "" });
  assert.ok(typeof sent === "object", String(sent));
  assert.equal(await router.reassignUnlicensed(sent, "t"), "to_staff");
  assert.deepEqual([(await book().get(manual))?.queue, (await sentTo(manual)).length, (await store.get(manual))?.status], ["firm_license_revoked", 1, "qualified"]);

  router.autoAssignInTests(true);
  // Two firms take turns; a second run of the same lead does nothing.
  const a = await lead(), b = await lead();
  await Promise.all([router.processLead(a), router.processLead(a)]);
  await router.processLead(b);
  assert.deepEqual([(await sentTo(a)).length, (await sentTo(b)).length], [1, 1]);
  assert.deepEqual([...(await sentTo(a)), ...(await sentTo(b))].sort(), [one, two].sort());
  assert.ok((await router.lastAssignedAt(one)) && (await router.lastAssignedAt(two)));
  assert.equal((await book().get(a))?.firm.startsWith("FAKE"), true);

  // Both shut for the day: the lead is held until one opens, and staff are asked to call.
  const monday = Date.parse("2027-01-04T05:00:00Z"); // midnight in New York, closed
  const hours = { ...DEFAULT_SCHEDULE, always: false, days: Array(7).fill({ open: "09:00", close: "17:00" }) };
  await saveSchedule(one, hours, "t");
  await saveSchedule(two, hours, "t");
  const real = Date.now;
  Date.now = () => monday;
  const held = await lead();
  await router.processLead(held);
  assert.deepEqual([(await book().get(held))?.queue, await sentTo(held)], [router.WAITING, []]);
  assert.deepEqual((await warmCalls(monday)).map((w) => [w.leadId, w.calledAt]), [[held, null]]);
  assert.deepEqual([await warmCallDone(held, "t"), await warmCallDone(held, "t")], [true, false]);

  // The firms open: the next sweep assigns it, once.
  const opens = Date.parse((await book().get(held))!.retryAt!);
  Date.now = () => opens + 60_000;
  await Promise.all([router.retryRouting(Date.now(), true), router.retryRouting(Date.now(), true)]);
  Date.now = real;
  assert.deepEqual([(await sentTo(held)).length, (await book().get(held))?.queue], [1, ""]);
  assert.equal(await router.cancelHold(held, "t", "other"), false);
  router.autoAssignInTests(undefined);
  useTestDb(null);
  await pg.close(); // the faked clock leaves the test database's own timer armed
});
