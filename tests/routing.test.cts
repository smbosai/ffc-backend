import { acceptTerms } from "./terms-helper";
import { test } from "node:test";
import assert from "node:assert/strict";
delete process.env.FFC_LEADS_DATABASE_URL;
import { store, SAMPLE_ATTORNEYS } from "../src/lib/store";
import { qualify } from "../src/lib/routing/qualify";
import { pauses } from "../src/lib/receiving";
import { assignStats, candidates, processLead, setProfile } from "../src/lib/routing/router";
import type { IntakeInput } from "../src/lib/validate";

const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
// Each fake person gets their own number and email: the same ones would link them into one case.
let people = 0;
const input = (o: Partial<IntakeInput> = {}, state = "FL", lang: "en" | "es" = "en"): IntakeInput => ({
  name: "FAKE Route", phone: `555018${2000 + ++people}`, email: "", bestTime: "", accidentType: "Car Accidents", date: day(10), where: "", description: "",
  policeReport: "", injured: "yes", treatment: "yes", fault: "no", represented: "no", consentVersion: "2026-12-v1", consentText: "FAKE",
  source: { url: "", state, city: "", practice: "car-accidents", lang, utm: {} }, ...o,
});
const create = (i: IntakeInput) => store.create(i, "website", { ip: "", userAgent: "" });
const firmFor = (states: string[], extra: Partial<(typeof SAMPLE_ATTORNEYS)[number]> = {}) =>
  store.createAttorney({ firm: "FAKE Route Firm", contactName: "x", phone: "5550100181", email: "r@example.com", states, cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "", ...extra }, "t").then((a) => acceptTerms(a));
const verified = { capacity: 5, licenseVerified: true };

test("rules: qualified, not qualified with a reason, needs review", async () => {
  const q = async (o: Partial<IntakeInput>, state = "FL") => qualify(await create(input(o, state)));
  assert.ok((await q({ accidentType: "Wrongful Death" })).reasons.includes("wrongful_death")); // from the type, not only the page
  assert.deepEqual(await q({}), { outcome: "qualified", reasons: [] });
  assert.deepEqual((await q({ represented: "yes" })).reasons, ["has_lawyer"]);
  assert.deepEqual(await q({ injured: "no" }), { outcome: "needs_review", reasons: ["not_injured"] }); // not a hard fact
  assert.equal((await q({}, "TX")).outcome, "not_qualified");
  assert.ok((await q({ date: "" })).reasons.includes("missing_accident_date"));
  assert.ok((await q({}, "")).reasons.includes("missing_state"));
  assert.ok((await q({ fault: "partly" }, "NC")).reasons.includes("contributory_fault"));
  assert.equal((await q({ fault: "partly" }, "GA")).outcome, "qualified");
  assert.ok((await q({ date: day(380) }, "TN")).reasons.includes("deadline_passed"));
  assert.ok((await q({ description: "My son was hurt, he is in the hospital" })).reasons.includes("third_party"));
});

test("a qualified lead is assigned in under 90 s, through the referral service, with an audit trail", async () => {
  const firm = await firmFor(["FL"]); setProfile(firm.id, verified);
  const l = await create(input());
  const r = (await processLead(l.id))!;
  assert.equal(r.firm, "FAKE Route Firm");
  assert.ok(Date.parse(r.assignedAt!) - Date.parse(r.submittedAt) < 90_000);
  assert.equal((await store.get(l.id))!.status, "sent_to_attorney");
  assert.equal((await store.referrals(l.id))[0].sentBy, "system:router");
  const actions = (await store.audit(l.id)).map((e) => e.action);
  for (const a of ["lead.rules_checked", "lead.status_changed", "referral.created", "lead.assigned"]) assert.ok(actions.includes(a as never), a);
  await processLead(l.id); // a second run changes nothing
  assert.equal((await store.referrals(l.id)).length, 1);
  assert.equal(assignStats([r])!.n, 1);
});

test("ineligible firms are never picked: paused, not accepting, full, unverified, wrong state", async () => {
  const paused = await firmFor(["SC"], { active: false }); setProfile(paused.id, verified);
  const closed = await firmFor(["SC"]); setProfile(closed.id, verified); pauses().set(closed.id, { by: "ffc", reason: "capacity", note: "", resumeOn: "", at: "" });
  const full = await firmFor(["SC"]); setProfile(full.id, { ...verified, capacity: 0 });
  await firmFor(["SC"]); // no profile = not license-verified
  const far = await firmFor(["MS"]); setProfile(far.id, verified);
  const l = await create(input({}, "SC"));
  assert.deepEqual(await candidates(l), []);
  const r = (await processLead(l.id))!;
  assert.equal(r.queue, "no_eligible_firm");
  assert.equal((await store.referrals(l.id)).length, 0);
  assert.equal((await store.get(l.id))!.status, "qualified"); // still there for staff
});

test("a lead with a lawyer is never assigned; it waits in the staff queue", async () => {
  const l = await create(input({ represented: "yes" }));
  const r = (await processLead(l.id))!;
  assert.equal(r.queue, "not_qualified");
  assert.equal((await store.referrals(l.id)).length, 0);
  assert.equal((await store.get(l.id))!.status, "new");
});

test("round-robin: two eligible firms take turns", async () => {
  const a = await firmFor(["AL"]), b = await firmFor(["AL"]); setProfile(a.id, verified); setProfile(b.id, verified);
  const got = [];
  for (let i = 0; i < 4; i++) got.push((await processLead((await create(input({}, "AL"))).id))!.attorneyId);
  assert.notEqual(got[0], got[1]);
  assert.deepEqual([got[2], got[3]], [got[0], got[1]]);
});
