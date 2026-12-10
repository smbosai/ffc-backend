// Website step 1 saves the lead; step 2 only adds what is missing. Carlos's added question: person or company.
import { test } from "node:test";
import assert from "node:assert/strict";
delete process.env.FFC_LEADS_DATABASE_URL;
process.env.FFC_LEADS_INTAKE_SECRET = "intake-test-secret";
import { POST as intake } from "../src/app/api/v1/leads/route";
import { store } from "../src/lib/store";
import { qualify } from "../src/lib/routing/qualify";
import { parseAnswers } from "../src/lib/validate";
import { faultRule } from "../src/lib/routing/fault-rules";

const post = async (body: unknown, key: string, secret = "intake-test-secret") => {
  const r = await intake(new Request("http://x/", { method: "POST", headers: { "x-ffc-intake-secret": secret, "idempotency-key": key, "content-type": "application/json" }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
};
const step1 = (name: string) => ({ name, phone: "(555) 010-0160", consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", source: { url: "/", state: "FL", practice: "car-accidents", lang: "en" } });
const today = new Date().toISOString().slice(0, 10);

test("step 1 alone is saved and not qualified; step 2 fills the same lead without overwriting", async () => {
  const first = await post(step1("FAKE Two Step"), "key-two-step-0001");
  assert.equal(first.status, 201);
  const saved = (await store.get(first.body.id))!;
  assert.equal(qualify(saved).outcome, "needs_review");

  const answers = { step: 2, injured: "yes", represented: "no", fault: "other_side_mostly", accidentWhen: "week", otherPartyType: "company", otherPartyCompany: "  FAKE\nHauling Co  " + "x".repeat(300), state: "zz", name: "Someone Else", phone: "000", consent: false };
  assert.equal((await post(answers, "key-two-step-0001")).status, 200);
  const l = (await store.get(first.body.id))!;
  assert.deepEqual([l.name, l.phone, l.state, l.injured, l.accidentWhen, l.otherPartyType], ["FAKE Two Step", "(555) 010-0160", "FL", "yes", "week", "company"]); // contact and state untouched
  assert.ok(l.otherPartyCompany.startsWith("FAKE Hauling Co") && l.otherPartyCompany.length <= 120);
  assert.equal(qualify(l).outcome, "qualified");

  await post({ step: 2, injured: "no", represented: "yes" }, "key-two-step-0001");
  assert.equal((await store.get(first.body.id))!.injured, "yes"); // never overwritten
  const row = (await store.audit(first.body.id)).find((e) => e.action === "lead.updated")!;
  assert.equal(JSON.stringify(row.detail).includes("Hauling"), false); // field names only
});

test("step 2 needs the secret, a known key, an open lead and the time window", async () => {
  const first = await post(step1("FAKE Guarded"), "key-guarded-00001");
  assert.equal((await post({ step: 2, injured: "yes" }, "key-guarded-00001", "wrong")).status, 401);
  assert.equal((await post({ step: 2, injured: "yes" }, "key-unknown-00001")).status, 404);
  assert.equal((await post({ step: 2, injured: "yes" }, "")).status, 422);
  const real = Date.now;
  Date.now = () => real() + 3 * 3600_000;
  try { assert.equal((await post({ step: 2, injured: "yes" }, "key-guarded-00001")).status, 409); } finally { Date.now = real; }
  assert.equal((await store.get(first.body.id))!.injured, "");
});

test("approximate timing feeds the deadline check; own fault and over a year go to staff", () => {
  const base = { ...(parseAnswers({ injured: "yes", represented: "no", fault: "no", accidentWhen: "month" })), accidentType: "Car Accidents", state: "FL", description: "", where: "", source: { practice: "car-accidents", state: "FL" } } as never as Parameters<typeof qualify>[0];
  assert.equal(qualify({ ...base, accidentDate: "" }).outcome, "qualified");
  assert.ok(qualify({ ...base, accidentWhen: "older" }).reasons.includes("over_a_year"));
  assert.ok(qualify({ ...base, accidentWhen: "year", state: "TN", source: { ...base.source, state: "TN" } }).reasons.some((r) => r.startsWith("deadline")));
  assert.ok(qualify({ ...base, accidentWhen: "", accidentDate: today }).outcome === "qualified");
  assert.equal(parseAnswers({ otherPartyType: "person", otherPartyCompany: "ignored" }).otherPartyCompany, "");
});

test("the fault answer never turns a lead away; wrongful death is not turned away either", () => {
  const lead = (state: string, fault: string, over: object = {}) => ({ represented: "no", injured: "yes", fault, state, accidentType: "Car Accidents", accidentDate: today, accidentWhen: "", description: "", where: "", source: { practice: "car-accidents", state }, ...over }) as never as Parameters<typeof qualify>[0];
  const run = (state: string, fault: string) => { const q = qualify(lead(state, fault)); return [q.outcome, ...q.reasons]; };
  for (const state of ["FL", "GA", "NC", "TN", "SC", "AL", "MS", "LA"]) assert.deepEqual(run(state, "mostly_me"), ["needs_review", "self_reported_fault"], state);
  for (const state of ["NC", "AL"]) {
    assert.deepEqual(run(state, "no"), ["qualified"]); // only a confirmed "not at all" passes
    for (const f of ["other_side_mostly", "partly_me", "not_sure", "partly", "unsure"]) assert.deepEqual(run(state, f), ["needs_review", "contributory_fault"], `${state} ${f}`);
  }
  for (const state of ["FL", "GA", "TN", "SC", "MS", "LA"]) for (const f of ["other_side_mostly", "partly_me"]) assert.deepEqual(run(state, f), ["qualified"], `${state} ${f}`);
  const death = qualify(lead("FL", "other_side_mostly", { injured: "no", accidentType: "Wrongful Death", source: { practice: "wrongful-death", state: "FL" } }));
  assert.deepEqual([death.outcome, death.reasons], ["needs_review", ["wrongful_death"]]);
  assert.equal(parseAnswers({ state: "NY" }).state, "");
});

test("Louisiana: 51% bar for accidents from 2026-01-01 (the website's data); earlier accidents go to staff", () => {
  assert.deepEqual(faultRule("LA"), { kind: "bar", percent: 51, since: "2026-01-01" });
  assert.equal(faultRule("NC")?.kind, "contributory");
  assert.deepEqual(faultRule("GA"), { kind: "bar", percent: 50, since: "" });
  assert.equal(faultRule("MS")?.kind, "pure");
  const la = (accidentDate: string) => qualify({ represented: "no", injured: "yes", fault: "other_side_mostly", state: "LA", accidentType: "Car Accidents", accidentDate, accidentWhen: "", description: "", where: "", source: { practice: "car-accidents", state: "LA" } } as never, new Date("2026-06-01"));
  assert.equal(la("2025-12-31").reasons.includes("older_fault_rule"), true);
  assert.equal(la("2026-01-01").reasons.includes("older_fault_rule"), false);
});

test("every state we serve has a fault rule: a reworded states.json must not silently drop the NC/AL check", () => {
  for (const code of ["FL", "GA", "NC", "TN", "SC", "AL", "MS", "LA"]) assert.notEqual(faultRule(code), null, code);
});
