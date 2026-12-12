// A whole deletion request on a real Postgres (PGlite): the app's own store is the database one in this file.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { eq } from "drizzle-orm";
import { testDb } from "./pg-helper";

// Before anything loads the store: it is chosen once, by this variable. The address is never dialled.
process.env.FFC_LEADS_DATABASE_URL = "postgres://not-dialled";
process.env.FFC_IP_HASH_SALT = "test-salt-not-a-secret";
/* eslint-disable @typescript-eslint/no-require-imports */
const { useTestDb } = require("../src/db") as typeof import("../src/db");
const schema = require("../src/db/schema") as typeof import("../src/db/schema");
const { deleteOnRequest } = require("../src/lib/deletion") as typeof import("../src/lib/deletion");
const { firmRepo } = require("../src/lib/repo/firm") as typeof import("../src/lib/repo/firm");
const { numberStopped } = require("../src/lib/repo/do-not-contact") as typeof import("../src/lib/repo/do-not-contact");
const { firmReferrals, sendReferral } = require("../src/lib/repo/referrals") as typeof import("../src/lib/repo/referrals");
const { termsRepo } = require("../src/lib/repo/terms") as typeof import("../src/lib/repo/terms");
const { store } = require("../src/lib/store") as typeof import("../src/lib/store");
const { DbStore } = require("../src/lib/store-db") as typeof import("../src/lib/store-db");
const { parseIntake, parseAnswers } = require("../src/lib/validate") as typeof import("../src/lib/validate");
const { callerHash } = require("../src/lib/calls") as typeof import("../src/lib/calls");

type Db = import("../src/lib/repo/firm").Db;
let env: Awaited<ReturnType<typeof testDb>>, db: Db;
before(async () => { env = await testDb(); db = env.db as unknown as Db; useTestDb(env.db); });
after(() => useTestDb(null));

const ASK = { requestedBy: "person", channel: "phone", verification: "called_back", note: "", neverContact: true } as const;
const today = () => new Date().toISOString().slice(0, 10);

async function ready(name: string) {
  const [{ id }] = await env.db.insert(schema.attorneys).values({ firm: name, states: ["FL"], languages: ["en"] }).returning();
  await firmRepo(db, id).saveLicence({ state: "FL", holder: "FAKE Lawyer", number: "1", verifiedOn: today(), via: "bar site", by: "admin", reverifyBy: "" });
  const t = termsRepo(db, id);
  await t.publish({ effectiveOn: today(), leadFeeCents: 10000 }, "admin");
  await t.accept(1, (await t.history())[0].textHash, { memberId: "owner-1", ip: "203.0.113.5", userAgent: "test" });
  return id;
}
async function qualified(phone: string) {
  const p = parseIntake({ name: `FAKE Erase ${phone}`, phone, email: `p${phone}@example.com`, consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", description: "FAKE story", source: { state: "FL", lang: "en", url: "/x" } });
  assert.ok(p.ok);
  const l = await store.create(p.value, "website", { ip: "203.0.113.5", userAgent: "ua" });
  await env.db.update(schema.leads).set({ status: "qualified" }).where(eq(schema.leads.id, l.id));
  return l.id;
}
async function send(lead: string, firm: string, alsoReason?: string) {
  const r = await sendReferral(db, lead, firm, "staff-1", { fields: null, method: "portal", note: "", ...(alsoReason ? { alsoReason } : {}) });
  assert.ok(typeof r === "object", String(r));
  return r;
}
const row = async (id: string) => (await env.db.select().from(schema.referrals).where(eq(schema.referrals.id, id)))[0];
const notes = async (lead: string) => (await store.notes(lead)).map((n) => n.body).join("\n");

test("opened and unopened: one firm keeps it and staff are told, the other is withdrawn and cannot open it", async () => {
  assert.ok(store instanceof DbStore);
  const lead = await qualified("5550188001"), a = await ready("FAKE Opened Firm"), b = await ready("FAKE Unopened Firm");
  const first = await send(lead, a), second = await send(lead, b, "co_counsel");
  assert.equal(await firmReferrals(db, a).acknowledge(first.id, "member-a"), "ok");

  const out = await deleteOnRequest(lead, "admin-1", ASK);
  assert.ok(typeof out === "object", String(out));
  assert.deepEqual(out.firms, ["FAKE Opened Firm"]);
  assert.equal((await row(first.id)).revokedAt, null);
  const gone = await row(second.id);
  assert.ok(gone.revokedAt);
  assert.deepEqual([gone.outcome, gone.revokedReason], ["withdrawn", "deletion_request"]);
  assert.notEqual(await firmReferrals(db, b).acknowledge(second.id, "member-b"), "ok");
  assert.equal((await row(second.id)).acknowledgedAt, null);
  assert.match(await notes(lead), /URGENT[\s\S]*FAKE Opened Firm/);
  assert.match(await notes(lead), /FAKE Unopened Firm was withdrawn before the firm opened it/);

  assert.doesNotMatch(JSON.stringify([await row(first.id), await row(second.id), await store.get(lead), await store.audit(lead)]), /5550188001|FAKE Erase|FAKE story/);
  assert.equal(await numberStopped(db, "5550188001"), true);
});

test("a firm that opens it while the erase is under way keeps it and is counted as holding it", async (t) => {
  const lead = await qualified("5550188002"), a = await ready("FAKE Late Firm");
  const r = await send(lead, a);
  const revoke = store.revokeReferral.bind(store);
  t.mock.method(store, "revokeReferral", async (...args: Parameters<typeof revoke>) => {
    assert.equal(await firmReferrals(db, a).acknowledge(r.id, "member-a"), "ok");
    return revoke(...args);
  });
  const out = await deleteOnRequest(lead, "admin-1", ASK);
  assert.ok(typeof out === "object", String(out));
  assert.deepEqual(out.firms, ["FAKE Late Firm"]);
  assert.equal((await row(r.id)).revokedAt, null);
  assert.match(await notes(lead), /URGENT[\s\S]*FAKE Late Firm/);
  assert.doesNotMatch(await notes(lead), /withdrawn before the firm opened it/);
});

test("a lead nobody opened is withdrawn and closed", async () => {
  const lead = await qualified("5550188003");
  const r = await send(lead, await ready("FAKE Quiet Firm"));
  const out = await deleteOnRequest(lead, "admin-1", ASK);
  assert.ok(typeof out === "object" && out.firms.length === 0);
  assert.ok((await row(r.id)).revokedAt);
  assert.equal((await store.get(lead))!.status, "closed_lost");
});

test("an erasure locks the case first: a step-2 proof or a firm sent in the moment before it is not lost or left unerased", async () => {
  assert.ok(store instanceof DbStore);
  const make = async (phone: string) => {
    const p = parseIntake({ name: `FAKE Locked ${phone}`, phone, consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", description: "FAKE story", source: { state: "FL", lang: "en", url: "/x?a=1" } });
    assert.ok(p.ok);
    const key = crypto.randomUUID();
    const l = await store.create(p.value, "website", { ip: "203.0.113.5", userAgent: "ua", key });
    await env.db.update(schema.leads).set({ status: "qualified" }).where(eq(schema.leads.id, l.id));
    return { key, id: l.id };
  };
  const ask = { ...ASK, neverContact: false }; // so the erasure asks "is this number stopped?" after it has read the lead: the moment the race needs
  const real = store.isDoNotContact.bind(store);
  try {
    // (1) step 2 commits after the erasure read the lead, before its transaction: its consent proof must survive.
    const a = await make("5550188101");
    store.isDoNotContact = async (...args) => { await store.completeIntake(a.key, parseAnswers({ injured: "yes" })); return real(...args); };
    assert.equal(await store.eraseLead(a.id, "admin-1", ask), true);
    const after = (await store.get(a.id))!;
    assert.equal(after.consentProofs?.length, 2);
    assert.equal((await store.audit(a.id)).filter((e) => e.action === "consent.recorded").length, 2);
    assert.equal(after.source.url, "/x"); // the query string is gone from what the locked row held
    assert.equal(after.phone, "");

    // (2) a firm is sent the lead in that moment: its copy of the details is erased too.
    const b = await make("5550188102"), firm = await ready("FAKE Late Firm");
    let ref = "";
    store.isDoNotContact = async (...args) => { ref = (await send(b.id, firm)).id; return real(...args); };
    assert.equal(await store.eraseLead(b.id, "admin-1", ask), true);
    assert.doesNotMatch(JSON.stringify(await row(ref)), /5550188102|FAKE Locked|FAKE story/);
  } finally { store.isDoNotContact = real; }
});

test("a repeated erasure is a no-op, an unknown lead is false, and the stop is built from the phone the locked row holds", async () => {
  assert.ok(store instanceof DbStore);
  const make = async (phone: string) => {
    const p = parseIntake({ name: `FAKE Again ${phone}`, phone, consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", description: "FAKE story", source: { state: "FL", lang: "en", url: "/x" } });
    assert.ok(p.ok);
    return (await store.create(p.value, "website", { ip: "203.0.113.5", userAgent: "ua" })).id;
  };
  const count = async (lead: string, action: string) => (await store.audit(lead)).filter((e) => e.action === action).length;
  const ask = { ...ASK, neverContact: false };

  // Twice in a row: the second changes nothing (no second audit row, no second staff task) and gives the same answer.
  const a = await make("5550188201");
  assert.equal(await store.eraseLead(a, "admin-1", ASK, ["Deletion request note: once"]), true);
  const before = [await count(a, "lead.erased"), await count(a, "consent.pii_erased"), (await store.notes(a)).length];
  assert.equal(await store.eraseLead(a, "admin-1", ASK, ["Deletion request note: twice"]), true);
  assert.deepEqual([await count(a, "lead.erased"), await count(a, "consent.pii_erased"), (await store.notes(a)).length], before);
  assert.deepEqual(before.slice(0, 2), [1, 1]);

  assert.equal(await store.eraseLead("00000000-0000-4000-8000-000000000000", "admin-1", ASK), false);

  // The phone changes between the first read and the lock (staff fixed a typo): the number that is stopped is the one the lead holds then.
  const b = await make("5550188202");
  const real = store.isDoNotContact.bind(store);
  // A call from the number the lead holds when the lock is taken: its caller hash must be cleared with the erasure.
  await env.db.insert(schema.calls).values({ id: "call-erase-noop", at: new Date(), channel: "google_ads", answered: true, callerHash: callerHash("5550188299"), last4: "8299" });
  try {
    store.isDoNotContact = async () => { await env.db.update(schema.leads).set({ phone: "5550188299" }).where(eq(schema.leads.id, b)); return true; };
    assert.equal(await store.eraseLead(b, "admin-1", ask), true);
  } finally { store.isDoNotContact = real; }
  assert.equal(await numberStopped(db, "5550188299"), true);
  assert.equal(await numberStopped(db, "5550188202"), false);
  assert.deepEqual((await env.db.select().from(schema.calls).where(eq(schema.calls.id, "call-erase-noop")))[0].callerHash, ""); // from the locked row's phone
});

