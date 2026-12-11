import { acceptTerms } from "./terms-helper";
import test from "node:test";
import assert from "node:assert/strict";

process.env.FFC_SAMPLE_DATA = "1";

import { POST as erase } from "../src/app/api/v1/leads/[id]/deletion/route";
import { charges, chargeLeadFee } from "../src/lib/billing/ledger";
import { verifyProofs } from "../src/lib/consent-proof";
import { deleteOnRequest } from "../src/lib/deletion";
import { addMessage, thread } from "../src/lib/messaging/threads";
import { store } from "../src/lib/store";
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
