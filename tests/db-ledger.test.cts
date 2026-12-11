// The ledger against Postgres: a fee when the firm (or an admin for it) acknowledges, a credit when we take the lead
// back for a listed reason, one fee per person per firm, and rows that cannot be rewritten.
import assert from "node:assert/strict";
import { before, test } from "node:test";

Object.assign(process.env, { FFC_LEADS_DATABASE_URL: "postgres://test:test@localhost:1/test", FFC_IP_HASH_SALT: "test-salt-not-a-secret" });
/* eslint-disable @typescript-eslint/no-require-imports -- loaded after the environment is set */

const day = () => new Date().toISOString().slice(0, 10);
let L: { db: ReturnType<typeof import("../src/db").db>; schema: typeof import("../src/db/schema"); store: typeof import("../src/lib/store").store };
let firm = "";

before(async () => {
  const { testDb } = require("./pg-helper") as typeof import("./pg-helper");
  const { useTestDb } = require("../src/db") as typeof import("../src/db");
  const { db } = await testDb();
  useTestDb(db);
  L = { db: db as never, schema: require("../src/db/schema"), store: (require("../src/lib/store") as typeof import("../src/lib/store")).store };
  const [a] = await L.db.insert(L.schema.attorneys).values({ firm: "FAKE Money Firm", states: ["FL"], languages: ["en"] }).returning();
  firm = a.id;
  await L.db.insert(L.schema.firmLicenses).values({ attorneyId: firm, state: "FL", holder: "FAKE", number: "1", verifiedOn: day(), via: "test", verifiedBy: "t", reverifyBy: "2099-01-01" });
  const { termsRepo } = require("../src/lib/repo/terms") as typeof import("../src/lib/repo/terms");
  const repo = termsRepo(L.db as never, firm);
  await repo.publish({ effectiveOn: day(), leadFeeCents: 10000, creditReasons: ["invalid_contact", "mistake"] }, "t");
  await repo.accept(1, (await repo.history())[0].textHash, { memberId: "owner", ip: "", userAgent: "t" });
});

let phones = 5550185000;
async function sent(extra: Record<string, unknown> = {}) {
  const { parseIntake } = require("../src/lib/validate") as typeof import("../src/lib/validate");
  const { eq } = require("drizzle-orm") as typeof import("drizzle-orm");
  const p = parseIntake({ name: "FAKE Money Person", phone: String(++phones), consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", source: { state: "FL", lang: "en" }, ...extra });
  assert.ok(p.ok);
  const l = await L.store.create(p.value, "website", { ip: "", userAgent: "" });
  await L.db.update(L.schema.leads).set({ status: "qualified" }).where(eq(L.schema.leads.id, l.id));
  const r = await L.store.refer(l.id, firm, "t", { fields: null, method: "portal", note: "" });
  assert.ok(typeof r === "object", String(r));
  return { lead: l.id, ref: r.id };
}
const rows = async (ref: string) => {
  const { eq } = require("drizzle-orm") as typeof import("drizzle-orm");
  return (await L.db.select().from(L.schema.charges).where(eq(L.schema.charges.referralId, ref))).map((c) => `${c.type}:${c.amountCents}`).sort();
};
const ack = (ref: string) => {
  const { firmReferrals } = require("../src/lib/repo/referrals") as typeof import("../src/lib/repo/referrals");
  return firmReferrals(L.db as never, firm).acknowledge(ref, "practice:owner");
};
const takeBack = (lead: string, reason: string) => {
  const { withdraw } = require("../src/lib/routing/router") as typeof import("../src/lib/routing/router");
  return withdraw(lead, "t", { reason });
};

test("one fee when acknowledged, none before; a credit only for a listed or always-credited reason", async () => {
  const a = await sent();
  assert.deepEqual(await rows(a.ref), []);
  assert.equal(await ack(a.ref), "ok");
  assert.equal(await ack(a.ref), "already");
  assert.deepEqual(await rows(a.ref), ["lead_fee:10000"]);
  assert.equal(await takeBack(a.lead, "no_contact"), 1); // not on the list: the fee stands
  assert.deepEqual(await rows(a.ref), ["lead_fee:10000"]);

  const b = await sent();
  await ack(b.ref);
  await takeBack(b.lead, "invalid_contact");
  assert.deepEqual(await rows(b.ref), ["credit:-10000", "lead_fee:10000"]);
  const c = await sent();
  await ack(c.ref);
  await takeBack(c.lead, "license_revoked"); // credited under every version
  assert.deepEqual(await rows(c.ref), ["credit:-10000", "lead_fee:10000"]);
  const d = await sent();
  await takeBack(d.lead, "mistake"); // never acknowledged: nothing to credit
  assert.deepEqual(await rows(d.ref), []);
  const billing = (await L.store.audit(b.lead)).map((e) => e.action).filter((x) => x.startsWith("billing."));
  assert.deepEqual(billing.sort(), ["billing.charged", "billing.credited"]);
});

test("an admin confirming by phone charges the same fee once", async () => {
  const { confirmByStaff } = require("../src/lib/practice/staff-confirm") as typeof import("../src/lib/practice/staff-confirm");
  const a = await sent();
  assert.equal(await confirmByStaff(a.lead, a.ref, "admin-1", "phone", "FAKE: spoke to intake"), "ok");
  assert.equal(await confirmByStaff(a.lead, a.ref, "admin-1", "phone", "again"), "already");
  assert.deepEqual(await rows(a.ref), ["lead_fee:10000"]);
  await takeBack(a.lead, "mistake");
  assert.equal(await confirmByStaff(a.lead, a.ref, "admin-1", "phone", "late"), "not_live");
});

test("two charged leads merged into one person keep one fee", async () => {
  const a = await sent({ email: "same@example.com" });
  const { eq } = require("drizzle-orm") as typeof import("drizzle-orm");
  const b = await sent({ name: "FAKE Other Name", email: "same@example.com" }); // another name: its own case at first
  await ack(a.ref);
  await ack(b.ref);
  await L.db.update(L.schema.leads).set({ name: "FAKE Money Person" }).where(eq(L.schema.leads.id, b.lead));
  await takeBack(b.lead, "no_contact"); // the fee stands, and the merge can then join them
  assert.equal(await L.store.mergeLeads(a.lead, b.lead, "admin-1", "same_person", false), "ok");
  assert.deepEqual([await rows(a.ref), await rows(b.ref)], [["lead_fee:10000"], ["credit:-10000", "lead_fee:10000"]]);
});

test("a charge cannot be rewritten or deleted, only its status", async () => {
  const { eq } = require("drizzle-orm") as typeof import("drizzle-orm");
  const a = await sent();
  await ack(a.ref);
  const mine = eq(L.schema.charges.referralId, a.ref);
  await assert.rejects(async () => { await L.db.update(L.schema.charges).set({ amountCents: 1 }).where(mine); });
  await assert.rejects(async () => { await L.db.delete(L.schema.charges).where(mine); });
  for (const change of [{ id: crypto.randomUUID() }, { referralId: crypto.randomUUID() }, { termsVersion: 9 }, { type: "adjustment" }, { at: new Date(0) }])
    await assert.rejects(async () => { await L.db.update(L.schema.charges).set(change).where(mine); });
  await L.db.update(L.schema.charges).set({ status: "disputed" }).where(mine);
  assert.deepEqual(await rows(a.ref), ["lead_fee:10000"]);
});
