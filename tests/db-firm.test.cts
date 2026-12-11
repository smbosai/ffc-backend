import assert from "node:assert/strict";
import { before, test } from "node:test";
import * as schema from "../src/db/schema";
import { DEFAULT_SCHEDULE } from "../src/lib/routing/schedule";
import { firmRepo, type Db } from "../src/lib/repo/firm";
import { testDb } from "./pg-helper";

let db: Db, pg: Awaited<ReturnType<typeof testDb>>["pg"];
let A = "", B = "";
const DAY = 86_400_000;
const date = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
const LICENCE = { state: "FL", holder: "FAKE Attorney", number: "FAKE-1", verifiedOn: date(-1), via: "FAKE bar lookup", by: "admin-1" };
const actions = async (id: string) => (await db.select().from(schema.auditEvents)).filter((e) => e.detail.attorneyId === id).map((e) => e.action);

before(async () => {
  ({ db, pg } = await testDb());
  const made = await db.insert(schema.attorneys).values([{ firm: "FAKE A", states: ["FL"], languages: ["en"] }, { firm: "FAKE B", states: ["FL"], languages: ["en"] }]).returning();
  [A, B] = made.map((a) => a.id);
});

test("licenses: ok, re-verify date, revoke, raise, restore", async () => {
  const f = firmRepo(db, A);
  assert.equal(await f.licenceOk("FL"), false);
  await f.saveLicence({ ...LICENCE, reverifyBy: date(3) });
  assert.equal(await f.licenceOk("FL"), true);
  assert.equal(await f.licenceOk("FL", Date.now() + 4 * DAY), false);
  assert.equal(await f.licenceOk("GA"), false);
  assert.equal(await f.revokeLicence("GA", "lapsed", "", "admin-1"), false);
  assert.equal(await f.revokeLicence("FL", "lapsed", "", "admin-1"), true);
  assert.equal(await f.licenceOk("FL"), false);
  assert.equal(await f.revokeLicence("FL", "other", "x", "admin-1"), false);
  assert.equal(await f.revokeLicence("FL", "suspended", "", "admin-1"), true); // raised
  assert.equal(await f.revokeLicence("FL", "disbarred", "", "admin-1"), true); // and again
  assert.equal(await f.revokeLicence("FL", "lapsed", "", "admin-1"), false); // never lowered
  assert.equal(await f.revokeLicence("FL", "suspended", "", "admin-1"), false);
  assert.equal((await f.licences())[0].revoked?.reason, "disbarred");
  await f.saveLicence(LICENCE);
  assert.equal(await f.licenceOk("FL"), true);
  assert.deepEqual((await actions(A)).sort(), ["license.revoked", "license.revoked", "license.revoked", "license.verified", "license.verified"]);
});

test("one firm never reads or changes another's rows", async () => {
  const b = firmRepo(db, B);
  assert.deepEqual(await b.licences(), []);
  assert.equal(await b.licenceOk("FL"), false);
  assert.equal(await b.revokeLicence("FL", "disbarred", "", "admin-1"), false);
  assert.equal(await firmRepo(db, A).licenceOk("FL"), true);
  await firmRepo(db, A).setPause({ by: "ffc", reason: "billing", note: "", resumeOn: "", at: new Date().toISOString() }, "admin-1");
  await firmRepo(db, A).saveOnboarding({ changesNote: "only A" });
  assert.deepEqual([await b.pause(), await b.onboarding()], [null, null]);
});

test("pause, hours and sign-up state keep their values; a passed resume date ends a pause", async () => {
  const f = firmRepo(db, B);
  assert.deepEqual(await f.schedule(), DEFAULT_SCHEDULE);
  await f.setPause({ by: "firm", reason: "capacity", note: "", resumeOn: date(2), at: new Date().toISOString() }, "t");
  assert.equal((await f.pause())?.by, "firm");
  assert.equal(await f.pause(Date.now() + 3 * DAY), null);
  await f.saveSchedule({ ...DEFAULT_SCHEDULE, dailyCap: 3 }, "t");
  await f.saveSchedule({ ...DEFAULT_SCHEDULE, dailyCap: 3 }, "t"); // no change, no second audit row
  assert.equal((await f.schedule()).dailyCap, 3);
  assert.equal((await f.pause())?.by, "firm"); // saving hours leaves the pause
  await f.resume("t");
  assert.equal(await f.pause(), null);
  assert.deepEqual((await actions(B)).sort(), ["firm.paused", "firm.resumed", "firm.schedule_changed"]);
  await f.saveOnboarding({});
  await f.saveOnboarding({ changesNote: "send the bar number" });
  assert.equal((await f.onboarding())?.changesNote, "send the bar number");
});

test("the database refuses what the app should never write, and a change without its audit row is not kept", async () => {
  const f = firmRepo(db, B);
  await assert.rejects(f.saveLicence({ ...LICENCE, state: "TX" }));
  await assert.rejects(pg.exec(`update firm_licenses set revoked_reason = 'lapsed' where attorney_id = '${A}'`)); // reason without a time
  await assert.rejects(firmRepo(db, "00000000-0000-4000-8000-000000000009").saveLicence(LICENCE));
  await pg.exec(`create function no_audit() returns trigger language plpgsql as $$ begin raise exception 'no audit'; end $$;
    create trigger no_audit before insert on audit_events for each row execute function no_audit();`);
  await assert.rejects(f.saveLicence(LICENCE));
  assert.equal(await f.licenceOk("FL"), false);
});
