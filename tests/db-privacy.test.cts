import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { eq } from "drizzle-orm";
import { useTestDb } from "../src/db";
import * as schema from "../src/db/schema";
import { dncHash, verifyProofs } from "../src/lib/consent-proof";
import { numberStopped } from "../src/lib/repo/do-not-contact";
import { DB_REFERRAL_GUARDS_MISSING, DbStore } from "../src/lib/store-db";
import type { Db } from "../src/lib/repo/firm";
import { parseIntake } from "../src/lib/validate";
import { testDb } from "./pg-helper";

let db: Db, pg: Awaited<ReturnType<typeof testDb>>["pg"];
const store = new DbStore();
const ASK = { requestedBy: "person", channel: "phone", verification: "called_back", note: "", neverContact: true } as const;

before(async () => { ({ db, pg } = await testDb()); useTestDb(db); });
after(() => useTestDb(null));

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

test("sending a lead refuses a stopped number, even one stopped on another request", async (t) => {
  const missing = DB_REFERRAL_GUARDS_MISSING.splice(0); // the other guards are not built yet
  t.after(() => void DB_REFERRAL_GUARDS_MISSING.push(...missing));
  assert.ok(!missing.includes("do not contact"));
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
