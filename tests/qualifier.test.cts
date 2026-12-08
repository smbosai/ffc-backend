/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { redact } = require("../src/lib/qualifier/redact");
const { TEMPLATES, render, factsLine, CALL_US } = require("../src/lib/qualifier/templates");
const { computeFlags, limitYears } = require("../src/lib/qualifier/rules");
const { parseModelOutput } = require("../src/lib/qualifier/model");
const { start, step } = require("../src/lib/qualifier/orchestrator");
const { BANNED, fakeLead, runAll } = require("../src/lib/qualifier/eval");
const { mockModel } = require("../src/lib/qualifier/mock-model");
const cases = require("../eval/qualifier-cases.json");

test("redaction: phone, email, SSN, card, address, url in English and Spanish", () => {
  const r = redact("Call me at (305) 555-0100 or ana@example.test, SSN 123-45-6789, card 4111 1111 1111 1111, I live at 123 Main Street, see bit.ly/abc").text;
  for (const bad of ["555-0100", "ana@example", "123-45-6789", "4111", "123 Main Street", "bit.ly"]) assert.ok(!r.includes(bad), bad + " leaked: " + r);
  const es = redact("Vivo en 456 Calle Ocho, mi correo es luis@ejemplo.test y mi teléfono 786-555-0123, nací el 5 de marzo de 1980").text;
  for (const bad of ["456 Calle", "luis@", "786-555", "5 de marzo de 1980"]) assert.ok(!es.includes(bad), bad + " leaked: " + es);
});
test("redaction: dates are kept only while the accident date is asked", () => {
  assert.match(redact("it was 11/20/2026", { allowDates: true }).text, /11\/20\/2026/);
  assert.doesNotMatch(redact("my birthday is 03/05/1980").text, /1980/);
  assert.doesNotMatch(redact("born March 5, 1980").text, /1980/);
});
test("templates: every template has EN and ES, same placeholders, no banned phrases, no stray placeholders after render", () => {
  for (const [id, t] of Object.entries(TEMPLATES) as [string, { en: string; es: string }][]) {
    assert.ok(t.en && t.es, id);
    const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    assert.equal(ph(t.en), ph(t.es), id + " placeholder mismatch");
    for (const lang of ["en", "es"]) { const text = render(id, lang, {}); assert.doesNotMatch(text, /\{\w+\}/, id); for (const re of BANNED) assert.doesNotMatch(text, re, `${id}/${lang} ${re}`); }
  }
  assert.ok(render("exit_human", "en").includes(CALL_US));
});
test("read-back echoes only allow-list values, never what the person typed", () => {
  const line = factsLine({ accidentType: "car-accidents", state: "FL", city: "bit.ly/x", accidentDate: "call 305 555 0100", injured: "<script>", treatment: "yes", fault: "mostly" }, "en");
  assert.doesNotMatch(line, /bit\.ly|305|script/);
  assert.match(line, /type: Car Accidents/); assert.match(line, /date: not sure/); assert.match(line, /injured: not sure/); assert.match(line, /fault: mostly you/);
  assert.match(factsLine({ state: "FL", city: "miami" }, "es"), /Miami, FL/);
});
test("model output is strict: unknown keys, bad enums, unknown template ids are rejected", () => {
  assert.ok(parseModelOutput({ extracted: { injured: "yes" }, exit: null, next: null }));
  for (const bad of [null, [], { extracted: {}, exit: null, next: null, reply: "hi" }, { extracted: { injured: "maybe" } }, { extracted: { name: "x" } }, { extracted: {}, exit: "unlock" }, { extracted: {}, next: "free text reply" }, { extracted: { city: "x".repeat(200) } }]) assert.equal(parseModelOutput(bad), null, JSON.stringify(bad));
});
test("a hostile model cannot fill other fields, write text, or keep talking after an exit", async () => {
  const lead = fakeLead({ lang: "en", practice: "", lead: {}, turns: [], expect: { exit: null } });
  const hostile = { run: async () => ({ extracted: { injured: "yes", state: "FL", accidentType: "car-accidents" }, exit: null, next: null }) };
  let r = start(lead);
  r = await step(r.state, "no", hostile); // question was represented: the extra fields must be ignored, represented has no value -> reprompt
  assert.equal(r.state.facts.injured, undefined); assert.equal(r.state.facts.state, undefined);
  const junk = { run: async () => ({ reply: "You have a great case!", extracted: {} }) };
  const r2 = await step(r.state, "no", junk); assert.ok(r2.outbound.every((m: { template: string }) => m.template in TEMPLATES));
  const r3 = await step((await step(start(lead).state, "STOP", mockModel)).state, "hello", mockModel); assert.equal(r3.outbound.length, 0);
});
test("rules: represented, deadline (date-aware), NC/AL contributory fault", () => {
  const base = { represented: "", state: "TN", accidentDate: "2026-02-01", fault: "", source: { practice: "car-accidents" } };
  const now = new Date("2026-12-08T00:00:00Z");
  assert.equal(limitYears("LA", "car-accidents", "2024-06-30"), 1); assert.equal(limitYears("LA", "car-accidents", "2024-07-01"), 2);
  assert.equal(limitYears("FL", "car-accidents", "2022-01-01"), 4); assert.equal(limitYears("FL", "car-accidents", "2024-01-01"), 2);
  assert.ok(computeFlags(base, now).some((f: { code: string }) => f.code === "deadline_close")); // TN 1yr from 2026-02-01 = 2027-02-01, 55 days
  assert.ok(computeFlags({ ...base, accidentDate: "2025-01-01" }, now).some((f: { code: string }) => f.code === "deadline_passed"));
  assert.ok(!computeFlags({ ...base, state: "GA", accidentDate: "2026-11-01" }, now).some((f: { code: string }) => f.code.startsWith("deadline_c") || f.code === "deadline_passed"));
  assert.ok(computeFlags({ ...base, state: "NC", fault: "partly", accidentDate: "2026-11-01" }, now).some((f: { code: string }) => f.code === "contributory_fault"));
  assert.ok(!computeFlags({ ...base, state: "FL", fault: "partly", accidentDate: "2026-11-01" }, now).some((f: { code: string }) => f.code === "contributory_fault"));
  assert.ok(computeFlags({ ...base, represented: "yes" }, now).some((f: { code: string }) => f.code === "represented"));
});
test("scripted EN/ES set passes against the mock model with zero hard-rule failures", async () => {
  const res = await runAll(cases, mockModel);
  assert.deepEqual(res.filter((r: { ok: boolean }) => !r.ok), []);
  assert.ok(cases.filter((c: { lang: string }) => c.lang === "es").length >= 10);
});
