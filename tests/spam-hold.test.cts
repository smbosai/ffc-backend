// A lead the website suspects is spam is kept, but no path may hand it to a firm until an admin clears it.
import { test } from "node:test";
import assert from "node:assert/strict";
delete process.env.FFC_LEADS_DATABASE_URL;
process.env.FFC_LEADS_INTAKE_SECRET = "test-intake-secret";
import { store } from "../src/lib/store";
import { referBlock } from "../src/lib/moves";
import { applyFilters, NO_FILTERS } from "../src/lib/lead-filters";
import { confirmByStaff } from "../src/lib/practice/staff-confirm";
import { referralState } from "../src/lib/practice/referral-state";
import { pauseFirm, resumeFirm } from "../src/lib/routing/router";
import { acceptTerms } from "./terms-helper";
import { processLead, reprocess, setProfile, sweep } from "../src/lib/routing/router";
import { POST as intakeRoute } from "../src/app/api/v1/leads/route";
import { PATCH as staffPatch } from "../src/app/api/v1/leads/[id]/route";
import { POST as refer } from "../src/app/api/v1/leads/[id]/referrals/route";
import { POST as clearSpam } from "../src/app/api/v1/leads/[id]/clear-spam/route";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) }) as never;
const req = (headers: Record<string, string>, method: string, body: unknown) => new Request("http://x/api/v1/leads", { method, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const staff = (token = "dev-token") => ({ authorization: `Bearer ${token}` });
const site = (key: string, ip = "") => ({ "x-ffc-intake-secret": "test-intake-secret", "idempotency-key": key, ...(ip ? { "x-ffc-client-ip": ip } : {}) });
const today = new Date().toISOString().slice(0, 10);
const body = { name: "FAKE Flag", phone: "5550100133", consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", date: today, injured: "yes", represented: "no", fault: "no", source: { url: "https://x.test/", state: "FL", practice: "car-accidents" } };
const flagged = { ...body, spam_suspect: true, spam_reason: "honeypot" };
let n = 0;
const submit = async (b: object, key = `flag-key-${++n}`) => (await (await intakeRoute(req(site(key), "POST", { ...b, phone: `555013${1000 + ++n}` }))).json()).id as string;
const firm = (async () => {
  const a = await store.createAttorney({ firm: "FAKE Flag Firm", contactName: "x", phone: "5550100134", email: "f@example.com", states: ["FL"], cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "" }, "t");
  setProfile(a.id, { capacity: 99, licenseVerified: true });
  return acceptTerms(a);
})();
const held = async (id: string) => { assert.equal((await store.referrals(id)).length, 0); assert.notEqual((await store.get(id))!.status, "sent_to_attorney"); };

test("the flag is a strict boolean from the website only", async () => {
  await firm;
  for (const v of ["true", 1, "yes", {}, undefined]) assert.equal((await store.get(await submit({ ...body, spam_suspect: v, spam_reason: "honeypot" })))!.spamSuspect, "", String(v));
  assert.equal((await store.get(await submit(flagged)))!.spamSuspect, "honeypot");
  assert.equal((await store.get(await submit({ ...flagged, spam_reason: "too_fast" })))!.spamSuspect, "too_fast");
  assert.equal((await store.get(await submit({ ...flagged, spam_reason: "<script>" })))!.spamSuspect, "unknown"); // still held
  const byStaff = (await (await intakeRoute(req(staff(), "POST", flagged))).json()).id;
  assert.equal((await store.get(byStaff))!.spamSuspect, "");
});

test("a flagged lead reaches no firm by any route", async () => {
  const a = await firm;
  const key = "flag-walk-0001", id = await submit(flagged, key);
  await processLead(id); await held(id);
  assert.equal((await reprocess(id))!.queue, "needs_review"); await held(id);
  await sweep(Date.now(), true); await held(id);
  // step 2, and a repeat of step 1 that tries to wipe the flag
  assert.equal((await intakeRoute(req(site(key), "POST", { step: 2, spam_suspect: false, email: "a@example.com" }))).status, 200);
  await submit(body, key);
  assert.equal((await store.get(id))!.spamSuspect, "honeypot");
  await reprocess(id); await held(id);
  // staff can work the lead but cannot send it, and no body field clears the flag
  assert.equal((await staffPatch(req(staff(), "PATCH", { status: "qualified", spamSuspect: "", spam_suspect: false }), ctx(id))).status, 200);
  const r = await refer(req(staff(), "POST", { attorneyId: a.id }), ctx(id));
  assert.equal(r.status, 409);
  assert.equal((await r.json()).error, "possible_spam");
  assert.equal(await store.refer(id, a.id, "system:router", { fields: null, method: "portal", note: "" }), "possible_spam");
  await held(id);
  assert.equal(referBlock((await store.get(id))!), "possible_spam");
});

test("a flagged step 2 marks a lead that is still waiting", async () => {
  const key = "flag-step2-001", id = await submit({ ...body, state: "", source: { url: "https://x.test/" } }, key);
  assert.equal((await intakeRoute(req(site(key), "POST", { step: 2, spam_suspect: true, spam_reason: "too_fast" }))).status, 200);
  assert.equal((await store.get(id))!.spamSuspect, "too_fast");
  await reprocess(id); await held(id);
});

test("flagged submits count against the intake limiter like any other", async () => {
  let status = 0;
  for (let i = 0; i < 11; i++) status = (await intakeRoute(req(site(`flag-limit-${i}xx`, "203.0.113.99"), "POST", flagged))).status;
  assert.equal(status, 429);
});

test("only an admin clears it, with a reason, audited; then it routes", async () => {
  await firm;
  const id = await submit(flagged);
  await processLead(id);
  const clear = (token: string, b: unknown) => clearSpam(req(staff(token), "POST", b), ctx(id));
  assert.equal((await clear("dev-agent-token", { reason: "reached_them" })).status, 403);
  assert.equal((await clear("prc_firm", { reason: "reached_them" })).status, 401);
  assert.equal((await clearSpam(req(site("k-000000000"), "POST", { reason: "reached_them" }), ctx(id))).status, 401);
  for (const b of [{}, { reason: "because" }, { reason: "__proto__" }]) assert.equal((await clear("dev-token", b)).status, 422);
  assert.equal((await clear("dev-token", { reason: "reached_them" })).status, 200);
  assert.equal((await clear("dev-token", { reason: "reached_them" })).status, 404);
  const e = (await store.audit(id)).find((x) => x.action === "lead.spam_cleared")!;
  assert.deepEqual([e.actor, e.detail.was, e.detail.reason], ["dev", "honeypot", "reached_them"]);
  await reprocess(id);
  assert.equal((await store.referrals(id)).length, 1);
});

test("the staff filter shows only flagged leads", async () => {
  const all = await store.list({});
  const shown = applyFilters(all, { ...NO_FILTERS, spam: "yes" }, "");
  assert.ok(shown.length && shown.length < all.length && shown.every((l) => l.spamSuspect));
});

test("a paused or resumed firm, and no terms, change nothing: the flag is checked first", async () => {
  const a = await firm;
  const id = await submit(flagged);
  await processLead(id);
  await pauseFirm(a.id, { by: "ffc", reason: "other", note: "", resumeOn: "" }, "t");
  assert.equal(await store.refer(id, a.id, "dev", { fields: null, method: "email", note: "" }), "possible_spam");
  await resumeFirm(a.id, "t");
  await sweep(Date.now(), true); await held(id);
});

test("if a referral ever existed on a flagged lead, staff cannot confirm it and nothing is charged", async () => {
  const a = await firm;
  const id = await submit(body);
  await processLead(id); // routed while clean
  const [ref] = await store.referrals(id);
  assert.equal(ref.attorneyId.length > 0 && Boolean(a), true);
  (await store.get(id))!.spamSuspect = "honeypot"; // forced: no route does this to a lead a firm holds
  assert.equal(await confirmByStaff(id, ref.id, "dev", "phone", ""), "possible_spam");
  assert.equal(referralState(ref.id).acknowledgedAt, null);
  assert.ok(!(await store.audit(id)).some((e) => e.action === "billing.charged" || e.action === "referral.confirmed_by_staff"));
});
