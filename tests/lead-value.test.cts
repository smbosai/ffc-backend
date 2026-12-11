// Lead value v1: the rules table, what it may not look at, the callback order, and that it stays on staff screens.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { callbackOrder, leadValue, lookupCarrier, valueInput, type ValueInput } from "../src/lib/value/lead-value";
import { STATE_LIMITS, usable } from "../src/lib/value/state-limits";
import { STATES } from "../src/lib/practices";
import type { Lead } from "../src/lib/types";

const NOW = new Date("2026-12-10T12:00:00Z");
const base: ValueInput = { practice: "car-accidents", accidentType: "Car Accidents", state: "GA", accidentDate: "2026-12-01", accidentWhen: "", injured: "yes", treatment: "yes", represented: "no", otherPartyType: "person", otherPartyCompany: "" };
const v = (o: Partial<ValueInput> = {}) => leadValue({ ...base, ...o }, NOW);

test("tier table", () => {
  assert.equal(v().tier, "medium");
  assert.equal(v({ otherPartyType: "company", otherPartyCompany: "FAKE Freight" }).tier, "high");
  assert.equal(v({ practice: "truck-accidents" }).tier, "high");
  assert.equal(v({ practice: "truck-accidents", treatment: "no" }).tier, "medium");
  assert.equal(v({ practice: "wrongful-death", treatment: "" }).tier, "high");
  assert.equal(v({ practice: "wrongful-death", injured: "no" }).tier, "low");
  assert.equal(v({ injured: "no", practice: "truck-accidents" }).tier, "low");
  assert.equal(v({ injured: "", treatment: "" }).tier, "medium", "an unanswered question never lowers it");
  assert.equal(v({ represented: "yes" }).tier, null);
  assert.equal(v({ practice: "motorcycle-accidents", state: "FL", otherPartyType: "company" }).tier, "high");
});

test("deadline: close under 60 days, Low once passed; without an exact date it asks staff to check", () => {
  assert.deepEqual([v({ state: "TN", accidentDate: "2026-01-20" }).flag, v({ state: "TN", accidentDate: "2026-04-01" }).flag], ["Deadline close", ""]);
  assert.equal(v({ state: "TN", accidentDate: "2024-01-01", otherPartyType: "company" }).tier, "low");
  const range = v({ state: "TN", accidentDate: "", accidentWhen: "year" });
  assert.deepEqual([range.flag, range.urgent, range.tier], ["Deadline check needed", true, "medium"]);
  for (const state of ["GA", "NC", ""]) {
    const older = v({ state, accidentDate: "", accidentWhen: "older" });
    assert.deepEqual([older.flag, older.urgent, older.tier], ["Deadline check needed", true, "medium"], state);
  }
});

test("a limits row without source, check date and sign-off is not used; today that is all eight", () => {
  assert.deepEqual(Object.keys(STATE_LIMITS).sort(), [...STATES].sort());
  for (const state of STATES) {
    assert.equal(usable(STATE_LIMITS[state]), false, state);
    assert.ok(v({ state }).drivers.includes(`${state} limits: not verified`), state);
    assert.doesNotMatch(v({ state }).drivers.join(), /\d+\/\d+\/\d+|PIP/, state);
  }
  const moto = { ...base, practice: "motorcycle-accidents", state: "FL" };
  assert.equal(leadValue(moto, NOW).tier, "high", "unverified Florida row changes nothing");
  const signed = { FL: { ...STATE_LIMITS.FL, source_url: "https://example.com/fl", checked_on: "2026-12-10", signed_off_by: "FAKE" } };
  assert.equal(leadValue(moto, NOW, "none", signed).tier, "medium", "FL private driver: no required injury cover");
  assert.equal(usable({ ...signed.FL, signed_off_by: "" }), false);
});

test("no dollar figure, no carrier claim without a lookup, drivers carry no company name", () => {
  const out = v({ otherPartyType: "company", otherPartyCompany: "FAKE Freight" });
  assert.doesNotMatch(JSON.stringify(out), /\$[0-9]{4,}|FAKE Freight/);
  assert.equal(lookupCarrier("FAKE Freight"), "not_checked");
  assert.match(out.drivers.join(), /not checked/);
  assert.equal(leadValue({ ...base, otherPartyType: "unsure" }, NOW, "matched").drivers.some((d) => d.includes("registered carrier")), true);
});

const lead = (id: string, minutesAgo: number, o: Partial<Lead> = {}, practice = "car-accidents") => ({
  id, createdAt: new Date(NOW.getTime() - minutesAgo * 60_000).toISOString(), status: "new", name: "FAKE", phone: "5550100100", language: "en", city: "",
  accidentType: "Car Accidents", state: "GA", accidentDate: "2026-12-01", accidentWhen: "", injured: "yes", treatment: "yes", represented: "no",
  otherPartyType: "person", otherPartyCompany: "", source: { practice, lang: "en", url: "", state: "GA", city: "", utm: {} }, ...o,
}) as unknown as Lead;

test("name, phone, language and city cannot change the value", () => {
  const a = lead("a", 1), b = lead("b", 1, { name: "Otro Nombre", phone: "7875550100", language: "es", city: "Miami" });
  assert.deepEqual(leadValue(valueInput(a), NOW), leadValue(valueInput(b), NOW));
});

test("callback order: deadline, then tier, then wait; a long wait beats both; nobody is left out", () => {
  const leads = [lead("low", 20, { injured: "no" }), lead("high", 2, {}, "truck-accidents"), lead("lawyer", 25, { represented: "yes" }), lead("urgent", 1, { state: "TN", accidentDate: "2026-01-20" }), lead("medium", 10), lead("done", 90, { status: "contacted" })];
  assert.deepEqual(callbackOrder(leads, NOW).map((l) => l.id), ["urgent", "high", "medium", "lawyer", "low"]);
  assert.equal(callbackOrder([...leads, lead("waiting", 31, { injured: "no" })], NOW)[0].id, "waiting");
});

test("only staff screens import it", () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
  const users = files("src").filter((f) => /\.tsx?$/.test(f) && /value\/lead-value|components\/LeadValue/.test(readFileSync(f, "utf8"))).sort();
  assert.deepEqual(users, ["src/app/leads/[id]/page.tsx", "src/app/page.tsx", "src/components/LeadBoard.tsx", "src/components/LeadValue.tsx", "src/components/LeadViews.tsx", "src/lib/routing/gaps.ts", "src/lib/routing/warm-calls.ts"]); // staff only: gap tier counts (never exported) and the warm-call order
});

test("do-not-contact and possible-spam leads are held out of the callback queue", () => {
  const leads = [lead("ok", 5), lead("dnc", 90, { doNotContact: true }), lead("spam", 90, { spamSuspect: true })];
  assert.deepEqual(callbackOrder(leads, NOW).map((l) => l.id), ["ok"]);
});
