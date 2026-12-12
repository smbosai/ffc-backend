// Adding a typed number to do-not-contact on a real Postgres (PGlite): one row and one audit entry even when two admins
// add it at once, only the hash is stored, and the number is refused everywhere a STOP is.
import assert from "node:assert/strict";
import { test } from "node:test";
import { eq } from "drizzle-orm";

Object.assign(process.env, { FFC_LEADS_DATABASE_URL: "postgres://not-dialled", FFC_IP_HASH_SALT: "test-salt-not-a-secret", FFC_LEADS_AUTH_SECRET: "test-only-secret-test-only-secret-1234", FFC_LEADS_AUTH_URL: "http://localhost:3000" });
/* eslint-disable @typescript-eslint/no-require-imports -- loaded after the environment is set */

test("two adds at once make one entry; the stop reaches the lead, the referral check and a later lead", async () => {
  const { testDb } = require("./pg-helper") as typeof import("./pg-helper");
  const { useTestDb } = require("../src/db") as typeof import("../src/db");
  const schema = require("../src/db/schema") as typeof import("../src/db/schema");
  const { store } = require("../src/lib/store") as typeof import("../src/lib/store");
  const { addNumberToStop } = require("../src/lib/dnc-add") as typeof import("../src/lib/dnc-add");
  const { dncHash } = require("../src/lib/consent-proof") as typeof import("../src/lib/consent-proof");
  const { numberStopped } = require("../src/lib/repo/do-not-contact") as typeof import("../src/lib/repo/do-not-contact");
  const { parseIntake } = require("../src/lib/validate") as typeof import("../src/lib/validate");
  const { termsRepo } = require("../src/lib/repo/terms") as typeof import("../src/lib/repo/terms");
  const { db } = await testDb();
  useTestDb(db);
  const today = new Date().toISOString().slice(0, 10);

  const make = async (phone: string) => {
    const p = parseIntake({ name: "FAKE Stop DB", phone, consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", source: { state: "FL", lang: "en", url: "/" } });
    assert.ok(p.ok);
    return (await store.create(p.value, "website", { ip: "", userAgent: "" })).id;
  };
  const [firm] = await db.insert(schema.attorneys).values({ firm: "FAKE Stop DB Firm", states: ["FL"], languages: ["en"] }).returning();
  await db.insert(schema.firmLicenses).values({ attorneyId: firm.id, state: "FL", holder: "FAKE", number: "1", verifiedOn: today, via: "test", verifiedBy: "t", reverifyBy: "2099-01-01" });
  const t = termsRepo(db as never, firm.id);
  await t.publish({ effectiveOn: today, leadFeeCents: 10000 }, "t");
  await t.accept(1, (await t.history())[0].textHash, { memberId: "m", name: "FAKE Owner", ip: "", userAgent: "" });

  const [firm2] = await db.insert(schema.attorneys).values({ firm: "FAKE Stop DB Firm Two", states: ["FL"], languages: ["en"] }).returning();
  await db.insert(schema.firmLicenses).values({ attorneyId: firm2.id, state: "FL", holder: "FAKE", number: "2", verifiedOn: today, via: "test", verifiedBy: "t", reverifyBy: "2099-01-01" });
  const t2 = termsRepo(db as never, firm2.id);
  await t2.publish({ effectiveOn: today, leadFeeCents: 10000 }, "t");
  await t2.accept(1, (await t2.history())[0].textHash, { memberId: "m", name: "FAKE Owner", ip: "", userAgent: "" });

  const open = await make("4045550143");
  await db.update(schema.leads).set({ status: "qualified" }).where(eq(schema.leads.id, open));
  const { sendReferral } = require("../src/lib/repo/referrals") as typeof import("../src/lib/repo/referrals");
  assert.equal(typeof (await sendReferral(db as never, open, firm.id, "staff-1", { fields: null, method: "portal", note: "" })), "object"); // a firm holds it before the stop
  assert.equal((await store.get(open))!.doNotContact, false);

  const [a, b] = await Promise.all([addNumberToStop("(404) 555-0143", "admin-1", "asked by letter"), addNumberToStop("404-555-0143", "admin-2", "")]);
  assert.deepEqual([a, b].map((x) => (typeof x === "object" ? x.result : x)).sort(), ["added", "already"]);
  assert.deepEqual([a, b].map((x) => (typeof x === "object" ? x.leads : x)), [1, 1]); // the database lookup finds the lead for both
  const notices = async () => (await db.select().from(schema.auditEvents)).filter((e) => e.leadId === open && e.action === "firm.notified_stop").length;
  assert.equal(await notices(), 1, "the firm holding the lead was told, once");
  const rows = await db.select().from(schema.doNotContact);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].numberHash, dncHash("4045550143"));
  const audit = (await db.select().from(schema.auditEvents)).filter((e) => e.action === "dnc.hashed" && (e.detail as Record<string, string>).channel === "staff_number");
  assert.equal(audit.length, 1);
  assert.doesNotMatch(JSON.stringify([rows, audit]), /4045550143|555.?0143/);

  assert.equal(await numberStopped(db as never, "404 555 0143"), true);
  assert.equal((await store.get(open))!.doNotContact, true);
  assert.equal(await store.refer(open, firm2.id, "t", { fields: null, method: "portal", note: "" }), "do_not_contact");
  const later = await make("(404) 555-0143");
  const held = (await store.get(later))!;
  assert.ok(held.doNotContact && held.newAfterStop); // saved and held for staff, as for a STOP
  assert.deepEqual(await addNumberToStop("12", "admin-1", ""), "invalid_number");
  assert.equal((await db.select().from(schema.doNotContact)).length, 1);

  // A lifted stop can be put back, and it is one row still.
  const { liftStop } = require("../src/lib/repo/do-not-contact") as typeof import("../src/lib/repo/do-not-contact");
  await liftStop(db as never, dncHash("4045550143"), "t", "inbound_call");
  assert.equal(await numberStopped(db as never, "404 555 0143"), false);
  assert.deepEqual(await addNumberToStop("404 555 0143", "admin-1", ""), { result: "added", leads: 2 });
  assert.equal(await numberStopped(db as never, "404 555 0143"), true);
  assert.equal((await db.select().from(schema.doNotContact)).length, 1);
  assert.equal(await notices(), 1, "the firm was not told a second time");
});
