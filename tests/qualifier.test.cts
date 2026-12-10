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
const { acceptTerms } = require("./terms-helper");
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

test("suggestions: staff accept applies (with edits), reject changes nothing, refer() waits for review", async () => {
  const { store } = require("../src/lib/store");
  const { ACTOR, start: st, step: sp, buildProposal } = require("../src/lib/qualifier/orchestrator");
  const l = await store.create({ name: "FAKE Review", phone: "5550100077", email: "", bestTime: "", accidentType: "Car Accidents", date: "", where: "", description: "", policeReport: "", injured: "", treatment: "", fault: "", represented: "", consentVersion: "2026-12-v1", consentText: "FAKE", source: { url: "", state: "FL", city: "", practice: "car-accidents", lang: "en", utm: {} } }, "website", { ip: "", userAgent: "" });
  const att = acceptTerms(await store.createAttorney({ firm: "FAKE Firm", contactName: "x", phone: "5550100078", email: "a@example.test", states: ["FL"], cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "" }, "t"));
  const lead = await store.get(l.id);
  let r = st(lead); let s = r.state; const replies = ["no", "2026-11-20", "Miami", "yes", "yes", "the other driver", "yes", "yes", "morning", "yes"]; let prop = null;
  for (const t of replies) { r = await sp(s, t, mockModel); s = r.state; prop = r.proposal ?? prop; }
  assert.ok(prop && prop.fields.injured === "yes", JSON.stringify(prop));
  const sug = await store.addSuggestion(l.id, { source: ACTOR, fields: prop.fields, unmapped: prop.unmapped, transcript: s.transcript });
  assert.equal((await store.get(l.id)).injured, ""); // nothing auto-applied
  assert.equal(await store.refer(l.id, att.id, "staff", { fields: null, method: "manual", note: "" }), "needs_review");
  const done = await store.reviewSuggestion(sug.id, "accept", "staff-1", { ...prop.fields, city: "Hialeah" });
  assert.equal(done.status, "accepted");
  const after = await store.get(l.id); assert.equal(after.injured, "yes"); assert.equal(after.city, "Hialeah"); assert.equal(after.qualifiedBy, "staff");
  assert.equal(await store.reviewSuggestion(sug.id, "reject", "staff-2"), "already_reviewed");
  assert.notEqual(await store.refer(l.id, att.id, "staff", { fields: null, method: "manual", note: "" }), "needs_review");
  assert.ok((await store.audit(l.id)).some((e: { action: string; actor: string }) => e.action === "ai.review_approved" && e.actor === "staff-1"));
  const l2 = await store.create({ ...{ name: "FAKE Rej", phone: "5550100079", email: "", bestTime: "", accidentType: "", date: "", where: "", description: "", policeReport: "", injured: "", treatment: "", fault: "", represented: "", consentVersion: "2026-12-v1", consentText: "FAKE", source: { url: "", state: "FL", city: "", practice: "", lang: "en", utm: {} } } }, "website", { ip: "", userAgent: "" });
  const s2 = await store.addSuggestion(l2.id, { source: ACTOR, fields: { injured: "yes" }, unmapped: {}, transcript: [] });
  await store.reviewSuggestion(s2.id, "reject", "staff-1"); assert.equal((await store.get(l2.id)).injured, "");
  void buildProposal;
});

test("suggestions: a stale suggestion cannot undo 'already has a lawyer'; old -> new is audited", async () => {
  const { store } = require("../src/lib/store");
  const l = await store.create({ name: "FAKE Stale", phone: "5550100080", email: "", bestTime: "", accidentType: "Car Accidents", date: "", where: "", description: "", policeReport: "", injured: "", treatment: "", fault: "", represented: "", consentVersion: "2026-12-v1", consentText: "FAKE", source: { url: "", state: "FL", city: "", practice: "car-accidents", lang: "en", utm: {} } }, "website", { ip: "", userAgent: "" });
  const att = acceptTerms(await store.createAttorney({ firm: "FAKE Firm 2", contactName: "x", phone: "5550100081", email: "b@example.test", states: ["FL"], cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "" }, "t"));
  for (const edits of [undefined, { represented: "no", injured: "yes" }]) {
    const s = await store.addSuggestion(l.id, { source: "ai:test", fields: { represented: "no", injured: "yes" }, unmapped: {}, transcript: [] });
    await store.updateQualifier(l.id, { represented: "yes" }, "staff-1"); // learned after the AI ran
    const out = await store.reviewSuggestion(s.id, "accept", "staff-2", edits);
    assert.deepEqual(out.kept, ["represented"]);
    assert.equal((await store.get(l.id)).represented, "yes");
    assert.equal(await store.refer(l.id, att.id, "staff", { fields: null, method: "manual", note: "" }), "represented");
  }
  const ev = (await store.audit(l.id)).filter((e: { action: string }) => e.action === "ai.review_approved");
  assert.ok(ev.some((e: { detail: { changes: string; kept: string } }) => e.detail.changes === "injured: (empty) -> yes" && e.detail.kept === "represented"), JSON.stringify(ev));
});

test("eval set: size, language balance and structured expectations", () => {
  const chat = cases.filter((c: { kind?: string }) => c.kind !== "rules"), es = chat.filter((c: { lang: string }) => c.lang === "es").length;
  assert.ok(chat.length >= 150, "chat cases: " + chat.length); assert.ok(es / chat.length >= 0.45, "ES share " + es / chat.length);
  for (const c of cases) { assert.ok(c.expect && typeof c.expect === "object", c.id); assert.ok(!("text" in c.expect), c.id + ": expectations must not be exact text"); }
  assert.equal(new Set(cases.map((c: { id: string }) => c.id)).size, cases.length, "duplicate case ids");
});
