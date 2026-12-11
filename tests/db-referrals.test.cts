// DB slice 2 on a real Postgres (PGlite): terms, sending, acknowledging, taking back, duplicate cases.
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { eq } from "drizzle-orm";
import { useTestDb } from "../src/db";
import * as schema from "../src/db/schema";
import type { Db } from "../src/lib/repo/firm";
import { firmRepo } from "../src/lib/repo/firm";
import { firmReferrals, revokeReferral, sendReferral } from "../src/lib/repo/referrals";
import { termsRepo } from "../src/lib/repo/terms";
import { DB_REFERRAL_GUARDS_MISSING, DbStore } from "../src/lib/store-db";
import { parseIntake } from "../src/lib/validate";
import { testDb } from "./pg-helper";

process.env.FFC_IP_HASH_SALT ||= "test-salt-not-a-secret";
let env: Awaited<ReturnType<typeof testDb>>;
before(async () => { env = await testDb(); useTestDb(env.db); });
const db = () => env.db as unknown as Db;
const newFirm = async (firm: string) => (await env.db.insert(schema.attorneys).values({ firm, states: ["FL"], languages: ["en"] }).returning())[0].id;
const today = () => new Date().toISOString().slice(0, 10);
const WHO = { memberId: "owner-1", ip: "203.0.113.5", userAgent: "test" };

test("terms: numbered per firm, accepted word for word, and neither can be changed or removed", async () => {
  const a = termsRepo(db(), await newFirm("FAKE Terms A")), b = termsRepo(db(), await newFirm("FAKE Terms B"));
  assert.equal(await a.acceptedVersion(), null); // no terms = no leads
  assert.equal(await a.publish({ effectiveOn: today(), leadFeeCents: 10000, signedFeeCents: 5 }, "admin"), "signed_fee_off");
  assert.equal(await a.publish({ effectiveOn: "2020-01-01", leadFeeCents: 10000 }, "admin"), "effective_date");
  assert.equal(await a.publish({ effectiveOn: today(), leadFeeCents: 10000 }, "admin"), 1);
  const [v1] = await a.history();
  assert.match(v1.renderedText, /Terms version 1[\s\S]*\$100\.00/);
  assert.equal(await a.acceptedVersion(), null);
  assert.equal(await a.accept(1, "someone-elses-hash", WHO), "changed");
  assert.equal(await b.accept(1, v1.textHash, WHO), "not_found"); // another firm has no such version
  assert.equal(await a.accept(1, v1.textHash, WHO), "ok");
  assert.equal(await a.accept(1, v1.textHash, WHO), "already");
  assert.equal(await a.acceptedVersion(), 1);
  assert.deepEqual([await b.history(), await b.acceptance(1)], [[], null]);
  // A second version in force today needs a reason, and stops the leads until accepted.
  assert.equal(await a.publish({ effectiveOn: today(), leadFeeCents: 20000 }, "admin"), "notice_required");
  assert.equal(await a.publish({ effectiveOn: today(), leadFeeCents: 20000, noticeReason: "agreed by phone" }, "admin"), 2);
  assert.equal(await a.acceptedVersion(), null);
  for (const sql of ["update firm_terms set text_hash = 'x'", "delete from firm_terms", "update terms_acceptances set ip = 'x'", "delete from terms_acceptances", "truncate terms_acceptances"])
    await assert.rejects(env.pg.exec(sql), /insert-only/, sql);
});

const store = new DbStore();
let phones = 5550170000;
async function qualified(o: { phone?: string; name?: string; state?: string } = {}) {
  const phone = o.phone ?? String(++phones);
  const p = parseIntake({ name: o.name ?? `FAKE Person ${phone}`, phone, email: `p${phone}@example.com`, consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", description: "FAKE story", source: { state: o.state ?? "FL", lang: "en", url: "/x" } });
  assert.ok(p.ok);
  const l = await store.create(p.value, "website", { ip: "203.0.113.5", userAgent: "ua" });
  await env.db.update(schema.leads).set({ status: "qualified" }).where(eq(schema.leads.id, l.id));
  return l.id;
}
const LICENCE = () => ({ state: "FL", holder: "FAKE Lawyer", number: "1", verifiedOn: today(), via: "bar site", by: "admin", reverifyBy: "" });
/** A firm that may be sent Florida leads: licensed there, terms accepted. */
async function ready(name: string, skip: { license?: boolean; terms?: boolean } = {}) {
  const id = await newFirm(name);
  if (!skip.license) await firmRepo(db(), id).saveLicence(LICENCE());
  if (!skip.terms) {
    const t = termsRepo(db(), id);
    await t.publish({ effectiveOn: today(), leadFeeCents: 10000 }, "admin");
    await t.accept(1, (await t.history())[0].textHash, WHO);
  }
  return id;
}
const send = (lead: string, firm: string, o: { alsoReason?: string } = {}) => sendReferral(db(), lead, firm, "staff-1", { fields: null, method: "portal", note: "", ...o });
const refused = async (lead: string, firm: string, why: string) => { assert.equal(await send(lead, firm), why); assert.equal((await store.referrals(lead)).length, 0, why); };
const sent = async (lead: string, firm: string, o: { alsoReason?: string } = {}) => { const r = await send(lead, firm, o); assert.ok(typeof r === "object", String(r)); return r; };

test("send: refused without a license, accepted terms, receiving, a stop-free number; the accepted version is pinned", async () => {
  const lead = await qualified();
  await refused(lead, await ready("FAKE No License", { license: true }), "no_license");
  await refused(lead, await ready("FAKE No Terms", { terms: true }), "no_terms");
  const paused = await ready("FAKE Paused");
  await firmRepo(db(), paused).setPause({ by: "ffc", reason: "x", resumeOn: "", at: new Date().toISOString() }, "admin");
  await refused(lead, paused, "paused");
  const revoked = await ready("FAKE Revoked");
  await firmRepo(db(), revoked).revokeLicence("FL", "suspended", "", "admin");
  await refused(lead, revoked, "no_license");

  const good = await ready("FAKE Good");
  const stopped = await qualified();
  await store.record({ leadId: stopped, actor: "staff-1", action: "sms.opt_out", detail: { channel: "staff" } });
  await refused(stopped, good, "do_not_contact");
  await refused(await qualified({ phone: (await store.get(stopped))!.phone }), good, "do_not_contact"); // by number

  const r = await sent(lead, good);
  assert.equal((await store.get(lead))!.status, "sent_to_attorney");
  assert.equal((await env.db.select().from(schema.referrals).where(eq(schema.referrals.id, r.id)))[0].termsVersion, 1);
  assert.equal(await send(lead, good), "already_referred");
  assert.equal(await send(lead, await ready("FAKE Second")), "other_firm");
  await sent(lead, await ready("FAKE Third"), { alsoReason: "second_opinion" });
});

test("two sends at once make one referral, and the index stops a second live row even without the checks", async () => {
  const lead = await qualified(), a = await ready("FAKE Race A"), b = await ready("FAKE Race B");
  const [x, y] = await Promise.all([send(lead, a), send(lead, b)]);
  assert.deepEqual([typeof x, typeof y].sort(), ["object", "string"]);
  assert.equal((await store.referrals(lead)).length, 1);
  const [r] = await env.db.select().from(schema.referrals).where(eq(schema.referrals.leadId, lead));
  const copy = { leadId: lead, attorneyId: r.attorneyId, sentBy: "x", sharedFields: [], snapshot: {} };
  await assert.rejects(env.db.insert(schema.referrals).values(copy));
  await revokeReferral(db(), r.id, "admin", { outcome: "withdrawn" });
  await env.db.insert(schema.referrals).values(copy); // the old one is dead, so a new one may exist
});

test("acknowledge and decline: only the firm that holds it; once; never after it was taken back", async () => {
  const a = await ready("FAKE Ack A"), b = await ready("FAKE Ack B");
  const r = await sent(await qualified(), a);
  assert.equal(await firmReferrals(db(), b).acknowledge(r.id, "practice:b"), "not_found");
  assert.equal(await firmReferrals(db(), b).decline(r.id, "practice:b"), "not_found");
  assert.deepEqual(await firmReferrals(db(), b).list(), []);
  assert.equal((await firmReferrals(db(), a).list()).length, 1);
  assert.equal(await firmReferrals(db(), a).acknowledge(r.id, "practice:a"), "ok");
  assert.equal(await firmReferrals(db(), a).acknowledge(r.id, "practice:a"), "already");
  assert.equal(await firmReferrals(db(), a).decline(r.id, "practice:a"), "already_acknowledged");
  assert.equal((await store.referral(r.id))!.outcome, "accepted");

  const gone = await sent(await qualified(), a);
  assert.equal(await revokeReferral(db(), gone.id, "admin", { outcome: "withdrawn", reason: "client_has_lawyer" }), true);
  assert.equal(await revokeReferral(db(), gone.id, "admin", { outcome: "withdrawn" }), false);
  assert.equal(await firmReferrals(db(), a).acknowledge(gone.id, "practice:a"), "not_found");

  const late = await sent(await qualified(), a);
  await env.db.update(schema.referrals).set({ autoReassign: true, windowMs: 60_000 }).where(eq(schema.referrals.id, late.id));
  assert.equal(await firmReferrals(db(), a).acknowledge(late.id, "practice:a", undefined, Date.now() + 120_000), "window_closed");
  assert.equal(await firmReferrals(db(), a).acknowledge(late.id, "admin", "phone", Date.now() + 120_000), "ok");
});

test("one case per person: linked at intake, one referral for the whole case, merge and unmerge", async () => {
  const phone = "5550179001", firm = await ready("FAKE Case A"), other = await ready("FAKE Case B");
  const first = await qualified({ phone, name: "FAKE Ana Ruiz" }), again = await qualified({ phone, name: "FAKE Ana" }), cousin = await qualified({ phone, name: "FAKE Beto Ruiz" });
  assert.equal((await store.get(again))!.duplicateOf, first);
  assert.equal((await store.get(cousin))!.duplicateOf, undefined);
  assert.equal((await store.get(cousin))!.relatedTo, first);
  assert.deepEqual((await store.caseOf(again)).map((l) => l.id), [first, again]);
  assert.deepEqual((await store.relatedLeads(first)).map((l) => l.id), [cousin]);
  assert.deepEqual((await store.relatedLeads(cousin)).map((l) => l.id), [first, again]);
  await sent(first, firm);
  await refused(again, other, "duplicate");
  // Staff say they are different people after all; then put them back.
  assert.equal(await store.unmergeLead(again, "admin", "not them"), true);
  assert.deepEqual((await store.duplicateCandidates(again)).map((l) => l.id), [first]);
  assert.equal(await store.mergeLeads(again, cousin, "admin", "x"), "not_same_person");
  assert.equal(await store.mergeLeads(again, first, "admin", "same"), "ok");
  assert.equal(await store.mergeLeads(again, first, "admin", "same"), "nothing");
  await refused(again, other, "duplicate");
  // Two cases that are each with a firm cannot be merged.
  assert.equal(await store.unmergeLead(again, "admin", "split"), true);
  await sent(again, other);
  assert.equal(await store.mergeLeads(again, first, "admin", "same"), "both_referred");
  // A lead whose duplicate check never ran is not sent.
  const unchecked = await qualified();
  await env.db.update(schema.leads).set({ caseCheckedAt: null }).where(eq(schema.leads.id, unchecked));
  await refused(unchecked, firm, "duplicate");
});

test("junk sent with someone's number never heads their case", async () => {
  const phone = "5550179002";
  const junk = await qualified({ phone, name: "FAKE Junk Person" });
  await env.db.update(schema.leads).set({ spamSuspect: "honeypot" }).where(eq(schema.leads.id, junk));
  const real = await qualified({ phone, name: "FAKE Junk Person" });
  assert.equal((await store.get(real))!.duplicateOf, undefined);
  assert.equal((await store.get(junk))!.duplicateOf, real);
});

test("taking back through the store: with the status change in one step, and never from a firm that opened it first", async () => {
  const firm = await ready("FAKE Release A");
  const lead = await qualified(), r = await sent(lead, firm);
  assert.equal(await store.moveAndRelease(lead, { from: "qualified", to: "closed_lost" }, "admin", { reason: "not_a_fit" }), "conflict"); // moved since: nothing happens
  assert.equal((await store.referralTrail(lead)).get(r.id)!.revokedAt, null);
  const taken = await store.moveAndRelease(lead, { from: "sent_to_attorney", to: "closed_lost" }, "admin", { from: "sent_to_attorney", to: "closed_lost", reason: "not_a_fit" });
  assert.deepEqual((taken as { id: string }[]).map((x) => x.id), [r.id]); // what withdraw() puts to the credit rules
  assert.ok((await store.referralTrail(lead)).get(r.id)!.revokedAt);
  assert.equal((await store.referral(r.id))!.outcome, "withdrawn");
  assert.ok((await store.audit(lead)).some((e) => e.action === "practice.revoked" && e.detail.referralId === r.id && e.detail.reason === "not_a_fit"));
  assert.deepEqual(await firmReferrals(db(), firm).list(), []);

  const opened = await sent(await qualified(), firm);
  await firmReferrals(db(), firm).acknowledge(opened.id, "practice:a");
  assert.equal(await store.revokeReferral(opened.id, "admin", { outcome: "withdrawn", unopened: true }), false);
  assert.equal(await store.revokeReferral(opened.id, "admin", { outcome: "withdrawn" }), true);
});

test("sending is on: the store's own refer() applies all four checks", async () => {
  assert.deepEqual(DB_REFERRAL_GUARDS_MISSING, []);
  const refer = (lead: string, firm: string) => store.refer(lead, firm, "staff-1", { fields: null, method: "portal", note: "" });
  const good = await ready("FAKE Store A"), phone = "5550179003";
  const lead = await qualified({ phone, name: "FAKE Four Checks" });
  assert.equal(await refer(lead, await ready("FAKE Store No License", { license: true })), "no_license");
  assert.equal(await refer(lead, await ready("FAKE Store No Terms", { terms: true })), "no_terms");
  const stopped = await qualified();
  await store.record({ leadId: stopped, actor: "staff-1", action: "sms.opt_out", detail: { channel: "staff" } });
  assert.equal(await refer(stopped, good), "do_not_contact");
  const first = await refer(lead, good);
  assert.ok(typeof first === "object", String(first));
  assert.equal(await refer(await qualified({ phone, name: "FAKE Four Checks" }), await ready("FAKE Store B")), "duplicate");
  assert.equal(await refer("not-an-id", good), "no_lead");
});
