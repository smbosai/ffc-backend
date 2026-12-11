// The hero form no longer asks for the accident type, so step 2 may be the first time we hear it. Routing, fees and the
// deadline rules read source.practice, so step 2 must set it, but only when the page did not already send one.
import { test } from "node:test";
import assert from "node:assert/strict";
delete process.env.FFC_LEADS_DATABASE_URL;
process.env.FFC_LEADS_INTAKE_SECRET = "intake-test-secret";
import { POST as intake } from "../src/app/api/v1/leads/route";
import { store } from "../src/lib/store";
import { candidates, processLead, reprocess, setProfile } from "../src/lib/routing/router";
import { feeFor, termsVersion } from "../src/lib/billing/terms";
import { acceptTerms } from "./terms-helper";

const post = async (body: unknown, key: string) => {
  const r = await intake(new Request("http://x/", { method: "POST", headers: { "x-ffc-intake-secret": "intake-test-secret", "idempotency-key": key, "content-type": "application/json" }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
};
// What the phone-first hero form sends: name, phone, consent, a place, and NO accident type and NO practice.
const hero = (name: string, phone: string) => ({ name, phone, consent: true, consentVersion: "2026-12-v1", lang: "en", source: { url: "/", state: "FL", practice: "", lang: "en" } });
const page = (name: string, phone: string) => ({ ...hero(name, phone), accidentType: "Car Accidents", source: { url: "/florida/car-accidents", state: "FL", practice: "car-accidents", lang: "en" } });
const answers = { step: 2, injured: "yes", represented: "no", fault: "no", accidentWhen: "week" };
const practiceOf = async (id: string) => (await store.get(id))!.source.practice;

test("hero-only lead: step 2 brings the type, the practice is set, the lead is routed and the fee is the practice's", async () => {
  const firm = acceptTerms(
    await store.createAttorney({ firm: "FAKE Truck Firm", contactName: "", phone: "", email: "", states: ["FL"], cities: [], accidentTypes: ["truck-accidents"], languages: ["en"], active: true, notes: "" }, "t"),
    { leadFeeCents: 10000, overrides: [{ state: "", practice: "truck-accidents", leadFeeCents: 25000, signedFeeCents: null }] },
  );
  setProfile(firm.id, { capacity: 20, licenseVerified: true });

  const first = await post(hero("FAKE Hero Only", "5550160201"), "key-step2-practice-1");
  assert.equal(first.status, 201);
  const id = first.body.id as string;
  assert.equal(await practiceOf(id), "");
  await processLead(id);
  const held = await store.get(id);
  assert.equal(held!.accidentType, "");
  assert.equal((await store.referrals(id)).length, 0); // nothing to route on yet
  assert.equal((await candidates(held!)).some((a) => a.id === firm.id), false); // the truck firm does not take an untyped lead

  assert.equal((await post({ ...answers, accidentType: "Truck Accidents" }, "key-step2-practice-1")).status, 200);
  const l = (await store.get(id))!;
  assert.deepEqual([l.source.practice, l.accidentType], ["truck-accidents", "Truck Accidents"]);
  const row = (await store.audit(id)).find((e) => e.action === "lead.updated" && /practice/.test(String(e.detail.fields)))!;
  assert.ok(row, "the change is on the audit trail");
  assert.equal(JSON.stringify(row.detail).includes("FAKE"), false); // field names only

  // Routing looks again at the lead that was held for having no practice: it qualifies and the truck firm can take it.
  const again = await reprocess(id);
  assert.deepEqual([again?.outcome, again?.reasons.includes("missing_accident_type"), again?.reasons.includes("unknown_accident_type")], ["qualified", false, false]);
  assert.equal((await candidates(l)).some((a) => a.id === firm.id), true);
  // The fee reads the practice at send time: the override applies now, and would not have applied before.
  const t = termsVersion(firm.id, 1)!;
  assert.deepEqual([feeFor(t, "leadFeeCents", l.state, l.source.practice), feeFor(t, "leadFeeCents", l.state, "")], [25000, 10000]);
});

test("a lead from a practice page keeps that practice even when step 2 names another one", async () => {
  const first = await post(page("FAKE Page Lead", "5550160202"), "key-step2-practice-2");
  const id = first.body.id as string;
  assert.equal(await practiceOf(id), "car-accidents");
  await post({ ...answers, accidentType: "Truck Accidents" }, "key-step2-practice-2");
  const l = (await store.get(id))!;
  assert.deepEqual([l.source.practice, l.accidentType], ["car-accidents", "Car Accidents"]); // the page wins; the answer is not stored either
  assert.equal((await store.audit(id)).some((e) => /practice/.test(String(e.detail.fields ?? ""))), false);
});

test("a practice-page lead with no stored type takes only a matching type; an unknown label sets no practice", async () => {
  const noType = (name: string, phone: string) => ({ ...page(name, phone), accidentType: "" });
  const a = (await post(noType("FAKE No Type A", "5550160203"), "key-step2-practice-3")).body.id as string;
  await post({ ...answers, accidentType: "Dog Bites & Animal Attacks" }, "key-step2-practice-3");
  assert.deepEqual([await practiceOf(a), (await store.get(a))!.accidentType], ["car-accidents", ""]); // differs from the page: dropped
  await post({ step: 2, accidentType: "car-accidents" }, "key-step2-practice-3");
  assert.equal((await store.get(a))!.accidentType, "car-accidents"); // the same practice may fill the empty type

  const b = (await post(hero("FAKE Unknown Type", "5550160204"), "key-step2-practice-4")).body.id as string;
  await post({ ...answers, accidentType: "Something else entirely" }, "key-step2-practice-4");
  assert.equal(await practiceOf(b), ""); // not one of our practices: staff see unknown_accident_type, as before
  assert.equal((await store.get(b))!.accidentType, "Something else entirely");
  // A later answer that IS one of our practices sets it (the old label was never a practice), and then it is fixed for good.
  await post({ step: 2, accidentType: "Truck Accidents" }, "key-step2-practice-4");
  assert.deepEqual([await practiceOf(b), (await store.get(b))!.accidentType], ["truck-accidents", "Something else entirely"]);
  await post({ step: 2, accidentType: "Dog Bites & Animal Attacks" }, "key-step2-practice-4");
  assert.equal(await practiceOf(b), "truck-accidents");
});
