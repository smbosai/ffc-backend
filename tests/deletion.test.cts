import { acceptTerms } from "./terms-helper";
import test from "node:test";
import assert from "node:assert/strict";

process.env.FFC_SAMPLE_DATA = "1";

import { alertAssigned, waitingOnFirms } from "../src/lib/alerts/ladder";
import { deliver, outbox } from "../src/lib/alerts/notifier";
import { ackDeadline, referralState } from "../src/lib/practice/referral-state";
import { sweep } from "../src/lib/routing/router";
import { POST as erase } from "../src/app/api/v1/leads/[id]/deletion/route";
import { ALWAYS_CREDITED } from "../src/lib/billing/reasons";
import { DELETION_NOTICE } from "../src/lib/messaging/stop-notice";
import { practiceStore } from "../src/lib/practice/store";
import { billedCents, charges, chargeLeadFee, creditOnWithdraw } from "../src/lib/billing/ledger";
import { verifyProofs, seal } from "../src/lib/consent-proof";
import { deleteOnRequest } from "../src/lib/deletion";
import { addMessage, thread } from "../src/lib/messaging/threads";
import { useTestDb } from "../src/db";
import { store } from "../src/lib/store";
import { DbStore } from "../src/lib/store-db";
import { getTableName } from "drizzle-orm";
import type { DeletionRequest } from "../src/lib/types";
import { callbackOrder } from "../src/lib/value/lead-score";
import { parseAnswers, parseIntake } from "../src/lib/validate";

const ASK: DeletionRequest = { requestedBy: "person", channel: "phone", verification: "callback", note: "", neverContact: true };
const SECRET = /Erase Person|5550199\d|erase\d*@example|PRIVATE-/i;
const sent = new Set<string>(); // a repeated Idempotency-Key would return the first lead
async function make(phone: string, o: Record<string, unknown> = {}) {
  const p = parseIntake({ name: "FAKE Erase Person", phone, email: "erase1@example.com", consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", desc: "PRIVATE-STORY", where: "PRIVATE-ROAD", injured: "yes", represented: "no", fault: "no", date: new Date().toISOString().slice(0, 10), source: { state: "SC", practice: "car-accidents", utm_term: "PRIVATE-TERM" }, attribution: { landing: "/", gclid: "PRIVATE-CLICK" }, ...o });
  assert.ok(p.ok);
  return store.create(p.value, "website", { ip: "203.0.113.9", userAgent: "UA", key: sent.has(phone) ? "" : (sent.add(phone), `erase-${phone}`) });
}
const firm = async () => acceptTerms(await store.createAttorney({ firm: "FAKE Erase Firm", contactName: "", phone: "", email: "", states: ["SC"], cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "" }, "t"));

test("details go from the case and everything that copied them; money, dates and the seal stay", async () => {
  const a = await make("5550199001"), dup = await make("5550199001");
  assert.equal((await store.get(dup.id))!.duplicateOf, a.id);
  const f = await firm();
  await store.setStatus(a.id, "qualified", "t");
  const r = await store.refer(a.id, f.id, "t", { fields: null, method: "portal", note: "PRIVATE-NOTE" });
  assert.ok(typeof r !== "string", String(r));
  referralState(r.id).acknowledgedAt = new Date().toISOString(); // the firm opened it
  await chargeLeadFee(r, "t");
  const billed = charges(f.id).map((c) => c.amountCents);
  addMessage(r, "firm", "x", "PRIVATE-MESSAGE");
  await store.addNote(a.id, "t", "PRIVATE-STAFF-NOTE");

  const out = await deleteOnRequest(dup.id, "admin-1", ASK);
  assert.ok(typeof out !== "string");
  assert.deepEqual([out.erased, out.firms], [2, [f.firm]]);
  for (const id of [a.id, dup.id]) {
    const l = (await store.get(id))!;
    assert.doesNotMatch(JSON.stringify([l, await store.notes(id), await store.referrals(id), await store.audit(id), thread(r.id)]), SECRET);
    assert.deepEqual(await store.clickIds(id), {});
    assert.equal(verifyProofs(l, await store.audit(id)), "ok");
    assert.equal(l.createdAt, id === a.id ? a.createdAt : dup.createdAt);
  }
  assert.deepEqual(charges(f.id).map((c) => c.amountCents), billed);
  assert.equal(referralState(r.id).revokedAt, null, "an opened referral stays: staff handle it");
  assert.ok((await store.notes(a.id)).some((n) => /URGENT: deletion request\. FAKE Erase Firm holds/.test(n.body)));
  assert.equal(await deleteOnRequest(a.id, "admin-1", ASK), "already");
});

test("never contacted again: by number, off the call list, no referral, no step 2 refill", async () => {
  const l = await make("5550199002", { name: "FAKE Erase Person Two", email: "erase2@example.com" });
  await deleteOnRequest(l.id, "admin-1", ASK);
  assert.equal(await store.isDoNotContact("(555) 019-9002"), true);
  assert.equal(callbackOrder([(await store.get(l.id))!]).length, 0);
  assert.equal(await store.refer(l.id, (await firm()).id, "t", { fields: null, method: "portal", note: "" }), "erased");
  assert.equal(await store.completeIntake("erase-5550199002", parseAnswers({ desc: "PRIVATE-AGAIN" })), "closed");
  assert.doesNotMatch(JSON.stringify(await store.get(l.id)), SECRET);
  const kept = await make("5550199003", { name: "FAKE Erase Person Three", email: "erase3@example.com" });
  await deleteOnRequest(kept.id, "admin-1", { ...ASK, neverContact: false });
  assert.equal(await store.isDoNotContact("5550199003"), false);
});

test("another name on the same phone is not erased; staff are told to check", async () => {
  const a = await make("5550199004", { email: "erase4@example.com" });
  const other = await make("5550199004", { name: "FAKE Someone Else", email: "" });
  const out = await deleteOnRequest(a.id, "admin-1", ASK);
  assert.ok(typeof out !== "string");
  assert.deepEqual(out.toCheck, [other.id]);
  assert.equal((await store.get(other.id))!.name, "FAKE Someone Else");
  assert.ok((await store.notes(other.id)).some((n) => n.body.includes("deletion request")));
});

test("admin only, fixed answers and a confirm; the note may not repeat their details", async () => {
  const l = await make("5550199005", { email: "erase5@example.com" });
  const call = (body: unknown, token = "dev-token") => erase(new Request("http://x/", { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body) }), { params: Promise.resolve({ id: l.id }) });
  const good = { requestedBy: "person", channel: "email", verification: "email_reply", confirm: true };
  assert.equal((await call(good, "")).status, 401);
  assert.equal((await call({ ...good, confirm: false })).status, 422);
  assert.equal((await call({ ...good, verification: "trust_me" })).status, 422);
  assert.equal((await (await call({ ...good, note: "rang 555-019-9005" })).json()).error, "note_has_details");
  assert.equal((await store.get(l.id))!.name, "FAKE Erase Person");
  assert.equal((await call(good)).status, 200);
  assert.ok((await store.audit(l.id)).some((e) => e.action === "lead.erased" && e.detail.verification === "email_reply"));
});

test("a failure midway can be retried; only a completed erase says already; the typed note stays erasable", async (t) => {
  const a = await make("5550199006", { email: "erase6@example.com" }), b = await make("5550199006", { email: "erase6@example.com" });
  const real = store.eraseLead.bind(store);
  let calls = 0;
  t.mock.method(store, "eraseLead", async (...args: Parameters<typeof real>) => { if (++calls === 2) throw new Error("boom"); return real(...args); });
  const ask = { ...ASK, note: "FAKE caller sounded sure" };
  await assert.rejects(deleteOnRequest(a.id, "admin-1", ask), /boom/);
  const left = [(await store.get(a.id))!, (await store.get(b.id))!].filter((l) => !l.erasure);
  assert.equal(left.length, 1);
  const out = await deleteOnRequest(a.id, "admin-1", ask);
  assert.ok(typeof out !== "string" && out.erased === 1);
  assert.equal(await deleteOnRequest(a.id, "admin-1", ask), "already");
  assert.doesNotMatch(JSON.stringify([await store.audit(a.id), (await store.get(a.id))!.erasure, await store.audit(b.id)]), /sounded sure/);
});

test("database erase is one transaction with the marker last: a failure writes nothing", async (t) => {
  const row = { id: "11111111-1111-4111-8111-111111111111", createdAt: new Date(), updatedAt: new Date(), status: "new", name: "FAKE Db Person", phone: "5550199007", email: "", where: "", description: "", state: "SC", city: "", language: "en", consentAt: new Date(), consentProofs: [], utm: {}, sourceUrl: "/x?a=1", consentSourceUrl: "/x?a=1", erasure: null };
  const alone: string[] = [];
  let batch: { op: string; table: string; values?: Record<string, unknown> }[] = [];
  const write = (op: string, table: unknown) => {
    const q = { op, table: getTableName(table as never), values: undefined as Record<string, unknown> | undefined,
      set(v: Record<string, unknown>) { q.values = v; return q; }, values_: null, where() { return q; },
      then() { alone.push(`${op} ${q.table}`); } };
    return Object.assign(q, { values: (v: Record<string, unknown>) => { (q as { values: unknown }).values = v; return q; } });
  };
  const read = (rows: unknown[]) => { const q = { from: (tb: unknown) => read(getTableName(tb as never) === "leads" ? [row] : []), leftJoin: () => q, where: () => q, orderBy: () => q, limit: () => q, then: (f: (r: unknown[]) => unknown) => f(rows) }; return q; };
  useTestDb({ select: () => read([]), update: (tb: unknown) => write("update", tb), insert: (tb: unknown) => write("insert", tb), batch: async (list: typeof batch) => { batch = list; throw new Error("boom"); } });
  t.after(() => useTestDb(null));
  await assert.rejects(new DbStore().eraseLead(row.id, "admin-1", ASK, ["task"]), /boom/);
  assert.deepEqual(alone, [], "no write outside the transaction");
  assert.equal(batch.at(-1)!.table, "leads");
  assert.ok(batch.some((q) => q.table === "lead_notes") && batch.some((q) => q.table === "audit_events"));
});

test("alerts for an erased lead are removed, reminders stop and it does not move by itself", async () => {
  const l = await make("5550199008", { email: "erase8@example.com" }), other = await make("5550199009", { name: "FAKE Other Alert", email: "" });
  const send = async (id: string) => {
    const f = await firm();
    await store.setStatus(id, "qualified", "t");
    const r = await store.refer(id, f.id, "system:router", { fields: null, method: "portal", note: "" });
    assert.ok(typeof r !== "string", String(r));
    await alertAssigned(r);
    // A firm with no members is told nothing, so log one message the way the ladder does.
    await deliver({ channel: "email", to: "owner@example.com", text: "New lead in SC" }, { audience: "firm", attorneyId: f.id, referralId: r.id, kind: "new" });
    return r;
  };
  const mine = await send(l.id), theirs = await send(other.id);
  assert.equal(await deleteOnRequest(l.id, "admin-1", ASK).then((o) => typeof o), "object");
  assert.deepEqual(outbox().filter((m) => m.referralId === mine.id), []);
  assert.ok(outbox().some((m) => m.referralId === theirs.id));
  assert.ok(!(await waitingOnFirms()).some((s) => s.referralId === mine.id));
  assert.equal(ackDeadline(mine), null);
  // Not opened: taken back, nothing charged, never sent again.
  assert.ok(referralState(mine.id).revokedAt);
  assert.equal((await store.referrals(l.id))[0].outcome, "withdrawn");
  assert.deepEqual(charges(mine.attorneyId), []);
  assert.ok((await store.audit(l.id)).some((e) => e.action === "practice.revoked" && e.detail.reason === "deletion_request"));
  assert.equal((await store.get(l.id))!.status, "closed_lost");
  await sweep(Date.now() + 3600_000, true);
  assert.equal((await store.referrals(l.id)).length, 1);
  assert.equal(await store.refer(l.id, (await firm()).id, "t", { fields: null, method: "portal", note: "" }), "erased");
  assert.ok(!(await store.notes(l.id)).some((n) => n.body.startsWith("URGENT")));
});

test("a firm that opens the lead while it is being erased keeps it and gets the urgent note", async (t) => {
  const l = await make("5550199010", { email: "erase10@example.com" }), f = await firm();
  await store.setStatus(l.id, "qualified", "t");
  const r = await store.refer(l.id, f.id, "t", { fields: null, method: "portal", note: "" });
  assert.ok(typeof r !== "string", String(r));
  const read = store.referrals.bind(store);
  let opened = false;
  // It opens right after the erase first reads the referrals.
  t.mock.method(store, "referrals", async (id: string) => { const out = await read(id); if (!opened && id === l.id) { opened = true; referralState(r.id).acknowledgedAt = new Date().toISOString(); } return out; });
  const result = await deleteOnRequest(l.id, "admin-1", ASK);
  assert.ok(typeof result !== "string");
  assert.deepEqual(result.firms, [f.firm]);
  assert.equal(referralState(r.id).revokedAt, null);
  assert.ok((await store.notes(l.id)).some((n) => n.body.startsWith("URGENT")));
  assert.ok(thread(r.id).some((m) => m.from === "system" && m.body === DELETION_NOTICE), "the firm is told");
});

test("a withdrawn referral cannot be opened afterwards, and a deletion withdrawal is never billed", async (t) => {
  const l = await make("5550199011", { email: "erase11@example.com" }), f = await firm();
  await store.setStatus(l.id, "qualified", "t");
  const r = await store.refer(l.id, f.id, "t", { fields: null, method: "portal", note: "" });
  assert.ok(typeof r !== "string", String(r));
  const portal = practiceStore({ kind: "practice", memberId: "m", practiceId: f.id, role: "owner" } as never);
  const get = store.get.bind(store);
  // The erase happens while the firm's Acknowledge is still looking things up.
  let erased = false;
  t.mock.method(store, "get", async (id: string) => { if (!erased) { erased = true; await deleteOnRequest(l.id, "admin-1", ASK); } return get(id); });
  assert.equal(await portal.acknowledge(r.id), "not_found");
  assert.equal(referralState(r.id).acknowledgedAt, null);
  assert.deepEqual(charges(f.id), []);

  assert.ok(ALWAYS_CREDITED.includes("deletion_request"));
  await chargeLeadFee(r, "t"); // had a fee somehow existed, this withdrawal credits it
  await creditOnWithdraw(r, "deletion_request", "t");
  assert.equal(billedCents(r.id), 0);
});

test("the sealed consent record never holds a page's query, so erasing leaves nothing behind", async () => {
  const l = await make("5550199012", { email: "erase12@example.com", source: { state: "SC", lang: "en", url: "/get-started?email=erase12@example.com#name=x" } });
  assert.equal(l.consentProofs![0].record.pageUrl, "/get-started");
  await deleteOnRequest(l.id, "admin-1", ASK);
  assert.doesNotMatch(JSON.stringify((await store.get(l.id))!.consentProofs), /erase12|name=x/);
});

test("a record sealed before that change, query and all, still verifies", async () => {
  const l = await make("5550199013", { email: "erase13@example.com" });
  const old = seal({ ...l.consentProofs![0].record, pageUrl: "/get-started?state=SC#top" });
  const audit = (await store.audit(l.id)).map((e) => (e.action === "consent.recorded" ? { ...e, detail: { hash: old.hash } } : e));
  assert.equal(verifyProofs({ ...l, consentProofs: [{ ...old, pii: l.consentProofs![0].pii }] }, audit), "ok");
});
