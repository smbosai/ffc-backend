import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { eq } from "drizzle-orm";
import { useTestDb } from "../src/db";
import * as schema from "../src/db/schema";
import type { ChatState } from "../src/lib/qualifier/chat";
import { dbChats } from "../src/lib/qualifier/chat-store";
import { chatDays, purgeExpired } from "../src/lib/retention";
import { dncHash, verifyProofs } from "../src/lib/consent-proof";
import { backfillDnc, numberStopped } from "../src/lib/repo/do-not-contact";
import { DbStore } from "../src/lib/store-db";
import type { Db } from "../src/lib/repo/firm";
import { parseIntake } from "../src/lib/validate";
import { testDb } from "./pg-helper";

let db: Db, pg: Awaited<ReturnType<typeof testDb>>["pg"];
const store = new DbStore();
const DAY = 86_400_000;
const ASK = { requestedBy: "person", channel: "phone", verification: "called_back", note: "", neverContact: true } as const;

before(async () => { ({ db, pg } = await testDb()); useTestDb(db); });
after(() => useTestDb(null));
// The audit log is locked: only a test, as the owner of the tables, lifts the lock to start from nothing.
const emptyAudit = () => pg.exec("ALTER TABLE audit_events DISABLE TRIGGER USER; DELETE FROM audit_events; ALTER TABLE audit_events ENABLE TRIGGER USER;");

async function make(phone: string, o: Record<string, unknown> = {}) {
  const p = parseIntake({ name: "FAKE Db Person", phone, email: `p${phone}@example.com`, consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", description: "FAKE story", source: { state: "SC", lang: "en", url: "/x?name=a", gclid: "FAKEGCLID" }, ...o });
  assert.ok(p.ok);
  return store.create(p.value, "website", { ip: "203.0.113.5", userAgent: "ua" });
}
const row = async (phone: string) => (await db.select().from(schema.doNotContact).where(eq(schema.doNotContact.numberHash, dncHash(phone))))[0];

test("consent proofs are saved and verify against the audit log", async () => {
  const l = await make("5550166001");
  const saved = (await store.get(l.id))!;
  assert.equal(saved.consentProofs!.length, 1);
  assert.equal(verifyProofs(saved, await store.audit(l.id)), "ok");
  const [proof] = saved.consentProofs!;
  await db.update(schema.leads).set({ consentProofs: [{ ...proof, record: { ...proof.record, at: "2020-01-01T00:00:00.000Z" } }] }).where(eq(schema.leads.id, l.id));
  assert.equal(verifyProofs((await store.get(l.id))!, await store.audit(l.id)), "mismatch");
});

test("a stop is kept by number, applies to another request, and a recorded lift removes it", async () => {
  const first = await make("5550166002");
  assert.equal(await numberStopped(db, "5550166002"), false);
  await store.record({ leadId: first.id, actor: "staff-1", action: "sms.opt_out", detail: { channel: "staff" } });
  assert.equal(await numberStopped(db, "(555) 016-6002"), true);
  assert.equal((await row("5550166002")).stoppedBy, "staff-1");
  assert.doesNotMatch(JSON.stringify(await db.select().from(schema.doNotContact)), /5550166002/);

  const again = await make("5550166002");
  assert.equal((await store.get(again.id))!.doNotContact, true);
  assert.equal(await store.clearStop(again.id, "staff-2", "inbound_call"), true);
  assert.equal(await numberStopped(db, "5550166002"), false);
  assert.deepEqual([(await row("5550166002")).liftedBy, (await row("5550166002")).liftedHow], ["staff-2", "inbound_call"]);
});

test("sending a lead refuses a stopped number, even one stopped on another request", async () => {
  const [firm] = await db.insert(schema.attorneys).values({ firm: "FAKE Firm", states: ["SC"], languages: ["en"] }).returning();
  const send = (id: string) => store.refer(id, firm.id, "t", { fields: null, method: "portal", note: "" });
  const other = await make("5550166003"), asked = await make("5550166004");
  await store.record({ leadId: asked.id, actor: "t", action: "sms.opt_out", detail: { channel: "chat" } });
  await db.update(schema.leads).set({ phone: "5550166004" }).where(eq(schema.leads.id, other.id));
  assert.equal(await send(other.id), "do_not_contact");
});

test("erasing in the database removes the details, keeps the proof and the stop", async () => {
  const l = await make("5550166005");
  await store.addNote(l.id, "staff-1", "FAKE note with the story");
  assert.equal(await store.eraseLead(l.id, "admin-1", ASK, ["task"]), true);
  const kept = JSON.stringify([await db.select().from(schema.leads).where(eq(schema.leads.id, l.id)), await store.notes(l.id), await store.audit(l.id)]);
  assert.doesNotMatch(kept, /5550166005|FAKE Db Person|FAKE story|FAKE note|FAKEGCLID|\?name=/);
  assert.equal(verifyProofs((await store.get(l.id))!, await store.audit(l.id)), "ok");
  assert.equal(await numberStopped(db, "5550166005"), true);
});

test("an erase that fails part way changes nothing", async () => {
  const l = await make("5550166006");
  await store.addNote(l.id, "staff-1", "FAKE note stays");
  await pg.exec(`CREATE FUNCTION no_dnc() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'boom'; END $$; CREATE TRIGGER no_dnc BEFORE INSERT ON do_not_contact FOR EACH ROW EXECUTE FUNCTION no_dnc();`);
  await assert.rejects(store.eraseLead(l.id, "admin-1", ASK, ["task"]));
  await pg.exec("DROP TRIGGER no_dnc ON do_not_contact;");
  const now = (await store.get(l.id))!;
  assert.equal(now.phone, "5550166006");
  assert.equal(now.erasure ?? null, null);
  assert.deepEqual((await store.notes(l.id)).map((n) => n.body), ["FAKE note stays"]);
  assert.ok(!(await store.audit(l.id)).some((e) => e.action === "lead.erased"));
});

test("retention removes click ids older than 90 days only", async () => {
  const l = await make("5550166007");
  const clicks = async () => (await db.select().from(schema.leads).where(eq(schema.leads.id, l.id)))[0].clickIds;
  assert.ok(await clicks());
  await store.purgeClickIds();
  assert.ok(await clicks());
  await store.purgeClickIds(Date.now() + 91 * 86_400_000);
  assert.equal(await clicks(), null);
});

test("chats in the database: one turn at a time, erased with the lead, and a late save cannot bring one back", async () => {
  const c = dbChats(() => db);
  const l = await make("5550166008");
  const state: ChatState = { lang: "en", queue: [], pending: null, misses: 0, turns: 0, end: null, transcript: [{ role: "ai", text: "FAKE question" }] as ChatState["transcript"] };
  assert.equal(await c.take("key-1"), null);
  assert.equal(await c.open("key-1", l.id, state), true);
  assert.equal(await c.open("key-1", l.id, state), false);
  assert.equal(await c.take("key-1"), "busy");
  await c.put("key-1", { ...state, turns: 1 });
  const [a, b] = await Promise.all([c.take("key-1"), c.take("key-1")]);
  assert.equal([a, b].filter((x) => x === "busy").length, 1);
  assert.equal((await c.states(l.id))[0].turns, 1);
  await store.eraseLead(l.id, "admin-1", ASK);
  await c.put("key-1", state); // the turn that was still running
  assert.deepEqual(await c.states(l.id), []);
});

test("the daily purge removes only what has expired", async () => {
  const c = dbChats(() => db);
  const l = await make("5550166009");
  await c.open("key-2", l.id, { lang: "en", queue: [], pending: null, misses: 0, turns: 0, end: null, transcript: [] });
  const now = Date.now(), at = (ms: number) => new Date(now + ms);
  await db.insert(schema.intakeHits).values([{ key: "old", windowStart: at(-2 * DAY), count: 1 }, { key: "new", windowStart: at(0), count: 1 }]);
  await db.insert(schema.rateLimit).values([{ id: "old", key: "203.0.113.1|/x", count: 1, lastRequest: now - 2 * DAY }, { id: "new", key: "203.0.113.2|/x", count: 1, lastRequest: now }]);
  await db.insert(schema.verification).values([{ id: "old", identifier: "a", value: "b", expiresAt: at(-DAY) }, { id: "new", identifier: "c", value: "d", expiresAt: at(DAY) }]);
  assert.deepEqual(await purgeExpired(db, now), { phoneCalls: 0, phoneNumbers: 0, chats: 0, chatCopies: 0, rateHits: 1, signInLimits: 1, sessions: 0, alertLinks: 0, verifications: 1 });
  assert.equal((await c.states(l.id)).length, 1);
  assert.equal((await purgeExpired(db, now + (chatDays() + 1) * DAY)).chats, 1);
  assert.deepEqual(await c.states(l.id), []);
});

test("the transcript period is a setting; answers and the consent record stay with the lead", async (t) => {
  t.after(() => delete process.env.FFC_CHAT_RETENTION_DAYS);
  for (const [set, want] of [["", 30], ["7", 7], ["0", 30], ["9999", 30], ["x", 30]] as const) {
    process.env.FFC_CHAT_RETENTION_DAYS = set;
    assert.equal(chatDays(), want, set);
  }
  process.env.FFC_CHAT_RETENTION_DAYS = "7";
  const l = await make("5550166010", { injured: "yes" });
  await store.addSuggestion(l.id, { source: "ai:chat-v1", fields: {}, unmapped: { chat: "human" }, transcript: [{ role: "ai", text: "FAKE chat line" }] as never });
  assert.equal((await purgeExpired(db, Date.now() + 6 * DAY)).chatCopies, 0);
  assert.equal((await purgeExpired(db, Date.now() + 8 * DAY)).chatCopies, 1);
  assert.doesNotMatch(JSON.stringify(await db.select().from(schema.aiSuggestions)), /FAKE chat line/);
  const kept = (await store.get(l.id))!;
  assert.equal(kept.injured, "yes");
  assert.equal(verifyProofs(kept, await store.audit(l.id)), "ok");
});

test("one source for do-not-contact: the list marks leads, and without the key everyone counts as stopped", async (t) => {
  const l = await make("5550166011");
  await db.insert(schema.doNotContact).values({ numberHash: dncHash("5550166011"), stoppedBy: "import" }); // no audit event at all
  assert.equal(await store.isDoNotContact("5550166011"), true);
  assert.equal((await store.get(l.id))!.doNotContact, true);
  assert.equal((await store.list({})).find((x) => x.id === l.id)!.doNotContact, true);
  const other = await make("5550166012");
  assert.equal((await store.get(other.id))!.doNotContact, false);
  const url = process.env.FFC_LEADS_DATABASE_URL, salt = process.env.FFC_IP_HASH_SALT;
  t.after(() => { if (url === undefined) delete process.env.FFC_LEADS_DATABASE_URL; else process.env.FFC_LEADS_DATABASE_URL = url; if (salt !== undefined) process.env.FFC_IP_HASH_SALT = salt; });
  process.env.FFC_LEADS_DATABASE_URL = "postgres://fake"; // a real deploy: no sample key
  delete process.env.FFC_IP_HASH_SALT;
  assert.equal(dncHash("5550166012"), "");
  assert.equal(await store.isDoNotContact("5550166012"), true);
  assert.equal((await store.get(other.id))!.doNotContact, true);
});

test("the one-off backfill puts earlier stops on the list, skips lifted ones and is safe to rerun", async () => {
  await db.delete(schema.doNotContact);
  await emptyAudit();
  const a = await make("5550166020"), b = await make("5550166021");
  const old = (leadId: string | null, action: string, detail: Record<string, string>, minutes: number) =>
    db.insert(schema.auditEvents).values({ leadId, actor: "t", action: action as never, detail, at: new Date(Date.now() + minutes * 60_000) });
  await old(a.id, "sms.opt_out", { channel: "chat" }, 1);
  await old(b.id, "sms.opt_out", { channel: "staff" }, 2);
  await old(b.id, "dnc.cleared", { verification: "inbound_call", phone: dncHash("5550166021") }, 3);
  await old(null, "dnc.hashed", { phone: dncHash("5550166022") }, 4); // erased since: only the hash is left
  assert.deepEqual(await backfillDnc(db), { stopped: 2, added: 2, unreadable: 0 });
  assert.deepEqual(await Promise.all(["5550166020", "5550166021", "5550166022"].map((n) => numberStopped(db, n))), [true, false, true]);
  assert.deepEqual(await backfillDnc(db), { stopped: 2, added: 0, unreadable: 0 });
});

test("the backfill does nothing on an empty database, and refuses without the key", async (t) => {
  await db.delete(schema.doNotContact);
  await emptyAudit();
  assert.deepEqual(await backfillDnc(db), { stopped: 0, added: 0, unreadable: 0 });
  const url = process.env.FFC_LEADS_DATABASE_URL, salt = process.env.FFC_IP_HASH_SALT;
  t.after(() => { if (url === undefined) delete process.env.FFC_LEADS_DATABASE_URL; else process.env.FFC_LEADS_DATABASE_URL = url; if (salt !== undefined) process.env.FFC_IP_HASH_SALT = salt; });
  process.env.FFC_LEADS_DATABASE_URL = "postgres://fake";
  delete process.env.FFC_IP_HASH_SALT;
  await assert.rejects(backfillDnc(db), /nothing was written/);
});
