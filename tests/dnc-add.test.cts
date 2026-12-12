// Staff add a typed number to do-not-contact: admin only, validated, only the keyed hash is stored, idempotent, and it
// blocks the same way a STOP does, for leads that exist and for ones that arrive later.
import { acceptTerms } from "./terms-helper";
import test from "node:test";
import assert from "node:assert/strict";

process.env.FFC_SAMPLE_DATA = "1";

import { POST as addRoute } from "../src/app/api/v1/dnc/route";
import { dncHash } from "../src/lib/consent-proof";
import { addNumberToStop, normalizeUs, reasonHasDetails } from "../src/lib/dnc-add";
import { book } from "../src/lib/routing/book";
import { processLead, setProfile, WAITING } from "../src/lib/routing/router";
import { DEFAULT_SCHEDULE, localTime, setSchedule } from "../src/lib/routing/schedule";
import { store } from "../src/lib/store";
import { parseIntake } from "../src/lib/validate";
import type { Referral } from "../src/lib/types";

const post = (body: unknown, token: string | null = "dev-token") =>
  addRoute(new Request("http://x/", { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body) }));
const GOOD = { number: "(404) 555-0142", confirm: true };
const stopsFor = async () => (await store.audit(null as never)).filter((e) => e.action === "dnc.hashed" && e.detail.channel === "staff_number");
async function lead(phone: string, over: Record<string, unknown> = {}) {
  await new Promise((r) => setTimeout(r, 5));
  const p = parseIntake({ name: "FAKE Stop Person", phone, consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", injured: "yes", represented: "no", fault: "no", date: new Date().toISOString().slice(0, 10), source: { state: "SC", lang: "en", url: "/" }, ...over });
  assert.ok(p.ok);
  return store.create(p.value, "website", { ip: "", userAgent: "" });
}

test("a US number is read from the usual ways of writing it; anything else is refused", () => {
  for (const ok of ["(404) 555-0142", "404-555-0142", "404.555.0142", "+1 404 555 0142", "1-404-555-0142", "4045550142", " 404 555 0142 "]) assert.equal(normalizeUs(ok), "4045550142", ok);
  for (const bad of ["", "abc", "404555014", "40455501422", "+44 20 7946 0958", "+4045550142", "0045550142", "1045550142", "4040550142", "4041550142", "404-555-0142 ext 2", "2".repeat(60), "(404) 555-0142; drop table", `(404) 555-0142${" ".repeat(30)}`])
    assert.equal(normalizeUs(bad), null, bad);
});

test("the reason may not carry numbers, emails or anything like them", () => {
  for (const bad of ["call 404 555 0142", "me@example.com", "4045550142", "(404) 555-0142"]) assert.equal(reasonHasDetails(bad), true, bad);
  for (const ok of ["", "asked by letter", "person asked on the phone, 2 days ago"]) assert.equal(reasonHasDetails(ok), false, ok);
});

test("only a signed-in admin, with the confirm box ticked, and valid input", async () => {
  assert.equal((await post(GOOD, null)).status, 401);
  assert.equal((await post(GOOD, "dev-agent-token")).status, 403);
  assert.equal((await post({ number: GOOD.number })).status, 422); // no confirm
  assert.equal((await post({ confirm: true })).status, 422);
  const bad = await post({ number: "12345", confirm: true });
  assert.deepEqual([bad.status, (await bad.json()).error], [422, "invalid_number"]);
  const why = await post({ ...GOOD, reason: "she called from 404 555 0142" });
  assert.deepEqual([why.status, (await why.json()).error], [422, "reason_has_details"]);
  assert.equal((await stopsFor()).length, 0, "nothing was written by any refused request");
});

test("adding stores only the keyed hash; no number in the audit or the response; adding twice is a no-op", async () => {
  const first = await post({ ...GOOD, reason: `${"x".repeat(250)}` });
  const body = await first.json();
  assert.deepEqual([first.status, body.ok, body.result], [200, true, "added"]);
  const rows = await stopsFor();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].detail.phone, dncHash("4045550142"));
  assert.equal(rows[0].detail.reason!.length, 200); // capped
  assert.equal(rows[0].leadId, null);
  assert.doesNotMatch(JSON.stringify([rows, body]), /4045550142|404.?555.?0142|5550142/);

  const again = await post({ number: "+1 404-555-0142", confirm: true });
  assert.deepEqual([again.status, (await again.json()).result], [200, "already"]);
  assert.equal((await stopsFor()).length, 1, "no second audit row");
  assert.equal(await store.isDoNotContact("404 555 0142"), true);
});

test("it blocks like a STOP: a lead that holds the number now, a firm that has it, and one that arrives later", async () => {
  const firm = acceptTerms(await store.createAttorney({ firm: "FAKE Stop Firm", contactName: "", phone: "", email: "", states: ["SC"], cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "" }, "t"));
  setProfile(firm.id, { capacity: 50, licenseVerified: true });
  const open = await lead("8035550161"); // not stopped yet
  await store.setStatus(open.id, "qualified", "t");
  const sent = await store.refer(open.id, firm.id, "t", { fields: null, method: "portal", note: "" }) as Referral;
  assert.equal(typeof sent, "object", String(sent));
  const other = await lead("8035550162"); // a different person: untouched
  assert.equal((await store.get(open.id))!.doNotContact, false);

  const res = await (await post({ number: "803-555-0161", confirm: true })).json();
  assert.deepEqual([res.result, res.leads], ["added", 1]);
  const now = (await store.get(open.id))!;
  assert.equal(now.doNotContact, true);
  assert.equal((await store.get(other.id))!.doNotContact, false);
  // Nothing more can be sent to a firm for this number, and no firm is offered it.
  const second = acceptTerms(await store.createAttorney({ firm: "FAKE Second Stop Firm", contactName: "", phone: "", email: "", states: ["SC"], cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "" }, "t"));
  assert.equal(await store.refer(open.id, second.id, "t", { fields: null, method: "portal", note: "" }), "do_not_contact");
  assert.deepEqual(await store.matches(now), []);

  // A new request from the same number later is saved and held for staff, never routed.
  const later = await lead("(803) 555-0161");
  const held = (await store.get(later.id))!;
  assert.ok(held.doNotContact && held.newAfterStop);
  assert.equal((await processLead(later.id))!.queue, "asked_to_stop_before");
  assert.equal((await store.referrals(later.id)).length, 0);
});

test("an erased lead's number can be stopped by typing it", async () => {
  const gone = await lead("8035550171");
  await store.eraseLead(gone.id, "t", { requestedBy: "person", channel: "phone", verification: "called_back", note: "", neverContact: false });
  assert.equal(await store.isDoNotContact("803-555-0171"), false);
  assert.equal((await post({ number: "803-555-0171", confirm: true })).status, 200);
  assert.equal(await store.isDoNotContact("803-555-0171"), true);
});

const firmFor = async (name: string, state = "SC") => {
  const f = acceptTerms(await store.createAttorney({ firm: name, contactName: "", phone: "", email: "", states: [state], cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "" }, "t"));
  setProfile(f.id, { capacity: 50, licenseVerified: true });
  return f;
};
const told = async (leadId: string) => (await store.audit(leadId)).filter((e) => e.action === "firm.notified_stop").length;

test("the firm that holds the lead is told, once, even if the number is added again", async () => {
  const firm = await firmFor("FAKE Told Firm");
  const l = await lead("8035550181");
  await store.setStatus(l.id, "qualified", "t");
  assert.equal(typeof (await store.refer(l.id, firm.id, "t", { fields: null, method: "portal", note: "" })), "object");
  assert.equal(await told(l.id), 0);
  assert.deepEqual(await addNumberToStop("803-555-0181", "admin-1", ""), { result: "added", leads: 1 });
  assert.equal(await told(l.id), 1);
  assert.deepEqual(await addNumberToStop("803-555-0181", "admin-1", ""), { result: "already", leads: 1 });
  assert.equal(await told(l.id), 1, "the notice is posted once per referral");
});

test("if telling the firm fails after the stop is saved, adding the number again delivers the notice", async () => {
  const firm = await firmFor("FAKE Retry Firm");
  const l = await lead("8035550182");
  await store.setStatus(l.id, "qualified", "t");
  assert.equal(typeof (await store.refer(l.id, firm.id, "t", { fields: null, method: "portal", note: "" })), "object");
  const real = store.referrals.bind(store);
  let down = true;
  store.referrals = async (id: string) => { if (down && id === l.id) throw new Error("down"); return real(id); };
  try {
    await assert.rejects(addNumberToStop("803-555-0182", "admin-1", ""), /down/);
    assert.equal(await store.isDoNotContact("803-555-0182"), true, "the stop itself was saved");
    assert.equal(await told(l.id), 0, "the firm was not told yet");
    down = false;
    assert.deepEqual(await addNumberToStop("803-555-0182", "admin-1", ""), { result: "already", leads: 1 });
    assert.equal(await told(l.id), 1, "the second add delivered it");
  } finally { store.referrals = real; }
});

test("a lead waiting for a firm to open stops waiting", async () => {
  const f = await firmFor("FAKE Closed Firm", "MS"); // the only firm for its state, shut today
  const d = localTime(Date.now(), "America/New_York").date;
  setSchedule(f.id, { ...DEFAULT_SCHEDULE, vacations: [{ from: d, to: d }] });
  const l = await lead("8035550183", { source: { state: "MS", lang: "en", url: "/" } });
  assert.equal((await processLead(l.id))!.queue, WAITING);
  assert.deepEqual(await addNumberToStop("803-555-0183", "admin-1", ""), { result: "added", leads: 1 });
  assert.notEqual((await book().get(l.id))!.queue, WAITING);
  assert.equal((await book().get(l.id))!.queue, "auto_assign_cancelled");
});

test("a lead marked erased is left alone even if it still shows the number", async () => {
  const l = await lead("8035550184");
  (await store.get(l.id))!.erasure = { requestedBy: "person", channel: "phone", verification: "called_back", neverContact: true, at: new Date().toISOString(), by: "t" };
  assert.deepEqual(await addNumberToStop("803-555-0184", "admin-1", ""), { result: "added", leads: 0 });
});

test("the reason is checked in full before it is cut, and without the server key nothing is saved", async () => {
  const sneaky = `${"x".repeat(195)} 4045550145`; // the number would sit past the 200-character cut
  assert.equal(await addNumberToStop("(803) 555-0185", "admin-1", sneaky), "reason_has_details");
  const env = process.env as Record<string, string | undefined>, salt = env.FFC_IP_HASH_SALT, mode = env.NODE_ENV;
  delete env.FFC_IP_HASH_SALT; env.NODE_ENV = "production"; // no key and no development stub: the hash is ""
  try {
    assert.equal(await addNumberToStop("(803) 555-0185", "admin-1", ""), "no_key");
  } finally {
    if (salt !== undefined) env.FFC_IP_HASH_SALT = salt;
    env.NODE_ENV = mode;
  }
  assert.equal(await store.isDoNotContact("803-555-0185"), false, "nothing was written");
  const rows = (await stopsFor()).filter((e) => e.detail.phone === dncHash("8035550185"));
  assert.equal(rows.length, 0);
});

test("a number that was lifted can be added again", async () => {
  assert.equal((await addNumberToStop("803-555-0186", "admin-1", "")) !== "no_key", true);
  assert.equal(await store.isDoNotContact("803-555-0186"), true);
  await store.record({ leadId: null, actor: "t", action: "dnc.cleared", detail: { verification: "inbound_call", phone: dncHash("8035550186") } });
  assert.equal(await store.isDoNotContact("803-555-0186"), false);
  assert.deepEqual(await addNumberToStop("803-555-0186", "admin-1", ""), { result: "added", leads: 0 });
  assert.equal(await store.isDoNotContact("803-555-0186"), true);
});

