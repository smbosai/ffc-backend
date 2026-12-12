// Firm alerts and the escalation ladder on a real Postgres (PGlite). PGlite has one connection, so "two runs at once"
// shows the claims are conditional, not that Neon's locks behave: that is on the Neon QA list.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { eq } from "drizzle-orm";
import { testDb } from "./pg-helper";

// Before anything loads the store: it is chosen once, by this variable. The address is never dialled.
process.env.FFC_LEADS_DATABASE_URL = "postgres://not-dialled";
process.env.FFC_IP_HASH_SALT = "test-salt-not-a-secret";
process.env.FFC_ALERT_LINK_SECRET = "test-link-secret-not-a-secret";
process.env.FFC_APP_URL = "https://app.example.test";
process.env.CRON_SECRET = "cron-test-secret";
/* eslint-disable @typescript-eslint/no-require-imports */
const { useTestDb } = require("../src/db") as typeof import("../src/db");
const schema = require("../src/db/schema") as typeof import("../src/db/schema");
const { runDbSweep } = require("../src/lib/alerts/db-sweep") as typeof import("../src/lib/alerts/db-sweep");
const { alertPrefs, spendLinkDb } = require("../src/lib/repo/alerts") as typeof import("../src/lib/repo/alerts");
const { DEFAULT_PREFS } = require("../src/lib/alerts/prefs") as typeof import("../src/lib/alerts/prefs");
const { makeLink } = require("../src/lib/alerts/links") as typeof import("../src/lib/alerts/links");
const { firmNotifier, mockNotifier } = require("../src/lib/alerts/notifier") as typeof import("../src/lib/alerts/notifier");
const { flushOutbox, lateAssignments, waitingDb } = require("../src/lib/repo/sweep") as typeof import("../src/lib/repo/sweep");
const { firmRepo } = require("../src/lib/repo/firm") as typeof import("../src/lib/repo/firm");
const { firmReferrals, sendReferral } = require("../src/lib/repo/referrals") as typeof import("../src/lib/repo/referrals");
const { termsRepo } = require("../src/lib/repo/terms") as typeof import("../src/lib/repo/terms");
const { release } = require("../src/lib/routing/router") as typeof import("../src/lib/routing/router");
const { contactMatches, linkNewLead } = require("../src/lib/repo/duplicates") as typeof import("../src/lib/repo/duplicates");
const { firmRecipients } = require("../src/lib/repo/recipients") as typeof import("../src/lib/repo/recipients");
const { beatState } = require("../src/lib/ops/state") as typeof import("../src/lib/ops/state");
const { store } = require("../src/lib/store") as typeof import("../src/lib/store");
const { parseIntake } = require("../src/lib/validate") as typeof import("../src/lib/validate");
const cron = require("../src/app/api/v1/cron/sweep/route") as typeof import("../src/app/api/v1/cron/sweep/route");

type Db = import("../src/lib/repo/firm").Db;
type Sender = import("../src/lib/repo/sweep").Sender;
let env: Awaited<ReturnType<typeof testDb>>, db: Db;
before(async () => { env = await testDb(); db = env.db as unknown as Db; useTestDb(env.db); });
after(() => useTestDb(null));

const MIN = 60_000;
// Terms and licences are dated by calendar day (UTC), and the tests send referrals up to 16 minutes in the past. A firm
// whose terms start "today" has no terms in force 16 minutes ago when that was yesterday (00:00-00:16 UTC): so the firms
// here signed up two days ago, and `npm run test:midnight` runs this file with the clock at 00:05 UTC.
const SIGNED_UP = () => Date.now() - 2 * 24 * 60 * MIN;
const day = (at: number) => new Date(at).toISOString().slice(0, 10);
let phones = 5550190000;
async function firm(name: string) {
  const [{ id }] = await env.db.insert(schema.attorneys).values({ firm: name, states: ["FL"], languages: ["en"] }).returning();
  await firmRepo(db, id).saveLicence({ state: "FL", holder: "FAKE Lawyer", number: "1", verifiedOn: day(SIGNED_UP()), via: "bar site", by: "admin", reverifyBy: "" });
  const t = termsRepo(db, id);
  const at = SIGNED_UP();
  await t.publish({ effectiveOn: day(at), leadFeeCents: 10000 }, "admin", at);
  await t.accept(1, (await t.history())[0].textHash, { memberId: "owner-1", ip: "203.0.113.5", userAgent: "test" }, at);
  return id;
}
/** A fresh lead sent to a fresh firm `ago` minutes before `now`. */
async function send(by: string, ago: number, now = Date.now()) {
  const phone = String(++phones);
  const p = parseIntake({ name: `FAKE Sweep ${phone}`, phone, consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", description: "FAKE story", source: { state: "FL", lang: "en", url: "/x" } });
  assert.ok(p.ok);
  const lead = await store.create(p.value, "website", { ip: "203.0.113.5", userAgent: "ua" });
  await env.db.update(schema.leads).set({ status: "qualified" }).where(eq(schema.leads.id, lead.id));
  const firmId = await firm(`FAKE Sweep Firm ${phone}`);
  const r = await sendReferral(db, lead.id, firmId, by, { fields: null, method: "portal", note: "" }, now - ago * MIN);
  assert.ok(typeof r === "object", String(r));
  return { lead: lead.id, firm: firmId, ref: r.id };
}
const row = async (id: string) => (await env.db.select().from(schema.referrals).where(eq(schema.referrals.id, id)))[0];
const queued = async (ref: string) => (await env.db.select().from(schema.alertOutbox).where(eq(schema.alertOutbox.referralId, ref))).map((x) => x.kind).sort();
const audits = async (lead: string, action: string) => (await store.audit(lead)).filter((e) => e.action === action).length;
const outboxClear = () => env.db.delete(schema.alertOutbox);

const MEMBERS = [{ id: "m-owner", email: "owner@example.test", role: "owner" as const, active: true }, { id: "m-staff", email: "staff@example.test", role: "staff" as const, active: true }];
function sender(fail: (to: string) => boolean = () => false) {
  const sent: { to: string; text: string }[] = [];
  const s: Sender = { staffEmail: "ffc@example.test", members: async () => MEMBERS, notifier: { name: "test", send: async (m) => { if (fail(m.to)) throw new Error("down"); sent.push(m); } } };
  return { s, sent };
}

test("a send starts the ladder in its own transaction; only a router assignment can move on", async () => {
  const hand = await send("staff-1", 0), auto = await send("system:router", 0);
  assert.deepEqual([(await row(hand.ref)).autoReassign, (await row(auto.ref)).autoReassign, (await row(auto.ref)).windowMs], [false, true, 15 * MIN]);
  assert.deepEqual(await queued(hand.ref), ["new"]);
  const w = (await waitingDb(db)).find((x) => x.referralId === auto.ref)!;
  assert.deepEqual([w.remindMin, w.staffMin, w.text], [5, 10, "New Car Accidents lead in FL"]);
});

test("reminder at 5 minutes, staff at 10, once each however many runs overlap; an answered one is left alone", async () => {
  const now = Date.now();
  const waiting = await send("staff-1", 0, now), answered = await send("staff-1", 0, now);
  assert.equal(await firmReferrals(db, answered.firm).acknowledge(answered.ref, "m-owner"), "ok");
  await runDbSweep(now + 4 * MIN, false);
  assert.deepEqual(await queued(waiting.ref), ["new"]);
  await Promise.all([runDbSweep(now + 6 * MIN, false), runDbSweep(now + 6 * MIN, false)]);
  await Promise.all([runDbSweep(now + 11 * MIN, false), runDbSweep(now + 11 * MIN, false), runDbSweep(now + 12 * MIN, false)]);
  assert.deepEqual(await queued(waiting.ref), ["new", "reminder", "staff_alert"]);
  assert.deepEqual([await audits(waiting.lead, "alert.reminder"), await audits(waiting.lead, "alert.staff")], [1, 1]);
  assert.deepEqual(await queued(answered.ref), ["new"]);
});

test("after 15 minutes a router assignment goes back to staff once; by hand never; with auto-assign off never", async () => {
  const now = Date.now();
  const auto = await send("system:router", 16, now), hand = await send("staff-1", 16, now), early = await send("system:router", 14, now);
  await runDbSweep(now); // auto-assign is off with a database
  assert.equal((await row(auto.ref)).revokedAt, null);
  const [a, b] = await Promise.all([runDbSweep(now, true), runDbSweep(now, true)]);
  assert.equal(a.released + b.released, 1);
  const gone = await row(auto.ref);
  assert.deepEqual([Boolean(gone.revokedAt), gone.outcome], [true, "expired"]);
  assert.equal((await store.get(auto.lead))!.status, "qualified");
  assert.equal((await store.notes(auto.lead)).filter((n) => n.body.startsWith("URGENT")).length, 1);
  assert.equal(await audits(auto.lead, "practice.revoked"), 1);
  assert.deepEqual([(await row(hand.ref)).revokedAt, (await row(early.ref)).revokedAt], [null, null]);
});

test("a firm that acknowledged a moment before the take-back keeps the lead", async () => {
  const r = await send("system:router", 1);
  assert.equal(await firmReferrals(db, r.firm).acknowledge(r.ref, "m-owner"), "ok");
  assert.equal(await release(r.ref, r.lead, "expired"), false);
  assert.deepEqual([(await row(r.ref)).revokedAt, (await store.get(r.lead))!.status], [null, "sent_to_attorney"]);
});

test("a lead with no accident type yet: the waiting list and the sent alert say so, and still carry nothing personal", async () => {
  await outboxClear();
  const now = Date.now(), phone = String(++phones);
  const p = parseIntake({ name: `FAKE Sweep ${phone}`, phone, consent: true, consentVersion: "2026-12-v1", lang: "en", description: "FAKE story", source: { state: "FL", lang: "en", url: "/x" } }); // the hero form: no type, no practice
  assert.ok(p.ok);
  const lead = await store.create(p.value, "website", { ip: "203.0.113.5", userAgent: "ua" });
  await env.db.update(schema.leads).set({ status: "qualified" }).where(eq(schema.leads.id, lead.id));
  const r = await sendReferral(db, lead.id, await firm(`FAKE Sweep Firm ${phone}`), "system:router", { fields: null, method: "portal", note: "" }, now);
  assert.ok(typeof r === "object", String(r));
  assert.equal((await waitingDb(db)).find((x) => x.referralId === r.id)!.text, "New lead in FL (accident type not given yet)");
  const t = sender();
  await flushOutbox(db, t.s, now);
  assert.match(t.sent[0].text, /^FaultFreeClaims: New lead in FL \(accident type not given yet\)\. Open: https:\/\/app\.example\.test\/practice#o=/);
  assert.doesNotMatch(t.sent[0].text, /FAKE Sweep|FAKE story|555|undefined/);
});

test("sending: after the commit, once per person and channel, retried only where it failed", async () => {
  await outboxClear();
  const now = Date.now(), r = await send("staff-1", 0, now);
  const mock: Sender = { ...sender().s, notifier: mockNotifier };
  assert.equal(await flushOutbox(db, mock, now), 0); // no real sender yet: stays queued, no attempt used
  let down = true;
  const t = sender((to) => down && to === "staff@example.test");
  await flushOutbox(db, t.s, now);
  assert.deepEqual(t.sent.map((m) => m.to), ["owner@example.test"]);
  assert.match(t.sent[0].text, /^FaultFreeClaims: New Car Accidents lead in FL\. Open: https:\/\/app\.example\.test\/practice#o=/);
  assert.doesNotMatch(t.sent[0].text, /FAKE Sweep|FAKE story|555/);
  assert.equal(await flushOutbox(db, t.s, now + MIN), 0); // still claimed
  down = false;
  await Promise.all([flushOutbox(db, t.s, now + 3 * MIN), flushOutbox(db, t.s, now + 3 * MIN)]);
  assert.deepEqual(t.sent.map((m) => m.to), ["owner@example.test", "staff@example.test"]);
  assert.equal(await flushOutbox(db, t.s, now + 6 * MIN), 0);
  assert.ok(r);
});

test("sending: off-duty everywhere means the owner; an answered referral sends nothing; other firms' prefs are not read", async () => {
  await outboxClear();
  const now = Date.now(), quiet = await send("staff-1", 0, now), done = await send("staff-1", 0, now);
  const off = { ...DEFAULT_PREFS, days: [] };
  for (const m of MEMBERS) await alertPrefs(db, quiet.firm).save(m.id, off);
  await alertPrefs(db, done.firm).save("m-owner", DEFAULT_PREFS); // another firm cannot take over the row
  assert.deepEqual(await alertPrefs(db, quiet.firm).of("m-owner"), off);
  assert.deepEqual(await alertPrefs(db, done.firm).of("m-owner"), DEFAULT_PREFS);
  assert.equal(await firmReferrals(db, done.firm).acknowledge(done.ref, "m-owner"), "ok");
  const t = sender();
  await flushOutbox(db, t.s, now);
  assert.deepEqual(t.sent.map((m) => m.to), ["owner@example.test"]);
});

test("a one-tap link works once, only for its member, and not without the key", async () => {
  const token = makeLink("ref-1", "m-owner").split("#o=")[1];
  assert.equal(await spendLinkDb(db, token, "m-staff"), null);
  const [a, b] = await Promise.all([spendLinkDb(db, token, "m-owner"), spendLinkDb(db, token, "m-owner")]);
  assert.deepEqual([a, b].sort(), ["ref-1", null].sort());
  const second = makeLink("ref-1", "m-owner").split("#o=")[1];
  delete process.env.FFC_ALERT_LINK_SECRET;
  try { assert.equal(await spendLinkDb(db, second, "m-owner"), null); } finally { process.env.FFC_ALERT_LINK_SECRET = "test-link-secret-not-a-secret"; }
});

test("a deletion request removes the lead's alert rows", async () => {
  const r = await send("staff-1", 0);
  assert.equal(await store.eraseLead(r.lead, "admin-1", { requestedBy: "person", channel: "phone", verification: "called_back", note: "", neverContact: true }), true);
  assert.deepEqual(await queued(r.ref), []);
  assert.equal((await env.db.select().from(schema.referralAlerts).where(eq(schema.referralAlerts.leadId, r.lead))).length, 0);
});

test("the cron endpoint runs the database sweeper and leaves a heartbeat", async () => {
  assert.equal((await cron.GET(new Request("http://x/api/v1/cron/sweep"))).status, 401);
  const res = await cron.GET(new Request("http://x/api/v1/cron/sweep", { headers: { authorization: "Bearer cron-test-secret" } }));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).released, 0);
  assert.equal(await beatState("sweep"), "ok");
});

test("recipients are that firm's own active, verified accounts, nobody else's", async () => {
  const a = await firm("FAKE People A"), b = await firm("FAKE People B");
  const person = (id: string, firmId: string, firmRole: string, active = true, emailVerified = true) =>
    env.db.insert(schema.user).values({ id, name: id, email: `${id}@example.test`, role: "firm", firmId, firmRole, active, emailVerified });
  await person("p-a-owner", a, "owner");
  await person("p-a-staff", a, "staff");
  await person("p-a-left", a, "staff", false);
  await person("p-b-owner", b, "owner");
  await person("p-a-unverified", a, "staff", true, false);
  assert.deepEqual((await firmRecipients(db, a)).map((m) => [m.id, m.role]).sort(), [["p-a-owner", "owner"], ["p-a-staff", "staff"]]);
});

test("more than 500 due at once: every one is reminded and flagged, and the take-back list reaches them all", async () => {
  await env.db.delete(schema.alertOutbox);
  await env.db.delete(schema.referralAlerts);
  const now = Date.now(), sentAt = new Date(now - 20 * MIN), n = 620;
  const attorneyId = await firm("FAKE Bulk Firm");
  const leads = await env.db.insert(schema.leads).values(Array.from({ length: n }, (_, i) => ({ status: "sent_to_attorney" as const, name: `FAKE Bulk ${i}`, phone: String(5550200000 + i), consentGiven: true, consentText: "x", consentAt: sentAt }))).returning({ id: schema.leads.id });
  const refs = await env.db.insert(schema.referrals).values(leads.map((l) => ({ leadId: l.id, attorneyId, sentBy: "system:router", method: "portal", sharedFields: [], snapshot: {}, sentAt, autoReassign: true, windowMs: 15 * MIN }))).returning({ id: schema.referrals.id, leadId: schema.referrals.leadId });
  await env.db.insert(schema.referralAlerts).values(refs.map((r) => ({ referralId: r.id, leadId: r.leadId, remindAt: new Date(now - 15 * MIN), staffAt: new Date(now - 10 * MIN) })));
  const first = await runDbSweep(now, false);
  assert.deepEqual([first.reminded, first.staffAlerted], [n, n]);
  // The take-back list, page by page as the sweeper reads it (taking one back is tested above).
  const seen = new Set<string>();
  for (let page = await lateAssignments(db, now); page.length; page = await lateAssignments(db, now, page[page.length - 1].id)) for (const r of page) seen.add(r.id);
  assert.equal(refs.filter((r) => seen.has(r.id)).length, n);
  const again = await runDbSweep(now, false);
  assert.deepEqual([again.reminded, again.staffAlerted], [0, 0]);
});

test("real email: only with both settings, one request per verified member, no lead details, refused ones retried", async (t) => {
  await env.db.delete(schema.alertOutbox);
  const calls: { url: string; auth: string; body: { from: string; to: string; subject: string; text: string; html: string } }[] = [];
  let status = 500;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, auth: (init.headers as Record<string, string>).authorization, body: Object.fromEntries(init.body as URLSearchParams) as (typeof calls)[number]["body"] });
    return Response.json({ id: "m" }, { status });
  });
  t.after(() => { delete process.env.MAILGUN_API_KEY; delete process.env.FFC_FIRM_ALERT_FROM; });
  process.env.MAILGUN_API_KEY = "stub-not-a-key";
  assert.equal(firmNotifier().name, "mock"); // no sender address yet
  const now = Date.now(), r = await send("staff-1", 0, now);
  await env.db.insert(schema.user).values([
    { id: "p-real", name: "x", email: "real@example.test", role: "firm", firmId: r.firm, firmRole: "owner", emailVerified: true },
    { id: "p-unproven", name: "y", email: "unproven@example.test", role: "firm", firmId: r.firm, firmRole: "staff" },
  ]);
  await runDbSweep(now, false);
  assert.equal(calls.length, 0);
  process.env.FFC_FIRM_ALERT_FROM = "alerts@example.test";
  assert.equal((await runDbSweep(now, false)).sent, 0); // refused
  status = 200;
  assert.equal((await runDbSweep(now + 3 * MIN, false)).sent, 1);
  assert.equal((await runDbSweep(now + 4 * MIN, false)).sent, 0);
  const m = calls.at(-1)!;
  assert.deepEqual([m.url, m.auth, m.body.from, m.body.to], ["https://api.mailgun.net/v3/send.faultfreeclaims.com/messages", `Basic ${Buffer.from("api:stub-not-a-key").toString("base64")}`, "alerts@example.test", "real@example.test"]);
  assert.match(m.body.text, /New Car Accidents lead in FL\. Open: https:\/\/app\.example\.test\/practice#o=/);
  assert.match(m.body.html, /<a href="https:\/\/app\.example\.test\/practice#o=[^"]+"[^>]*>Open the lead<\/a>/);
  assert.doesNotMatch(JSON.stringify(calls.map((c) => c.body)), /FAKE Sweep|FAKE story|555019|unproven/);
});

test("declining after accepting is refused and the firm keeps the lead (database)", async () => {
  const r = await send("staff-1", 0);
  assert.equal(await firmReferrals(db, r.firm).acknowledge(r.ref, "m-owner"), "ok");
  assert.equal(await firmReferrals(db, r.firm).decline(r.ref, "m-owner"), "already_acknowledged");
  assert.deepEqual([(await row(r.ref)).revokedAt, await audits(r.lead, "practice.declined")], [null, 0]);
});

test("nobody to write to does not use up the attempts: the alert goes once there is somebody", async () => {
  await env.db.delete(schema.alertOutbox);
  const now = Date.now(), r = await send("staff-1", 0, now);
  const t = sender();
  const nobody: Sender = { ...t.s, members: async () => [] };
  for (let i = 0; i < 8; i++) await flushOutbox(db, nobody, now + i * 3 * MIN);
  await flushOutbox(db, t.s, now + 30 * MIN);
  assert.deepEqual(t.sent.map((m) => m.to), ["owner@example.test", "staff@example.test"]);
  assert.deepEqual(await queued(r.ref), ["new"]);
});

test("the go-live test lead goes to no firm, is never linked to a person, and so is never alerted", async () => {
  const phone = "5550195555";
  const p = parseIntake({ name: "FAKE Smoke Twin", phone, consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", source: { state: "FL", lang: "en", url: "/x" } });
  assert.ok(p.ok);
  const meta = { ip: "203.0.113.5", userAgent: "ua" };
  const real = await store.create(p.value, "website", meta);
  const fake = await store.create(p.value, "website", meta);
  await env.db.update(schema.leads).set({ status: "qualified", utm: { ffc_test: "yes" }, caseCheckedAt: null, duplicateOf: null }).where(eq(schema.leads.id, fake.id));
  assert.equal(await sendReferral(db, fake.id, await firm("FAKE Smoke Firm"), "staff-1", { fields: null, method: "portal", note: "" }), "test_lead");
  await linkNewLead(db, fake.id);
  assert.deepEqual((await env.db.select().from(schema.leads).where(eq(schema.leads.id, fake.id)))[0].duplicateOf, null);
  assert.deepEqual((await contactMatches(db, (await env.db.select().from(schema.leads).where(eq(schema.leads.id, real.id)))[0])).map((x) => x.id), []);
});
