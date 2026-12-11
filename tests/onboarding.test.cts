// Firm self-signup: nothing is received until an admin approves the coverage AND the terms are accepted.
import { test } from "node:test";
import assert from "node:assert/strict";
delete process.env.FFC_LEADS_DATABASE_URL;
import { SAMPLE_ATTORNEYS, store } from "../src/lib/store";
import { addAcceptance, addTerms, parseTerms, textHash } from "../src/lib/billing/terms";
import { licencesOf } from "../src/lib/licences";
import { onboardingOf, status } from "../src/lib/practice/onboarding";
import { processLead, profileOf, setProfile } from "../src/lib/routing/router";
import { POST as send } from "../src/app/api/v1/leads/[id]/referrals/route";
import { POST as login } from "../src/app/api/v1/practice/login/route";
import { POST as join } from "../src/app/api/v1/practice/invites/accept/route";
import { GET as mine, POST as step } from "../src/app/api/v1/practice/onboarding/route";
import { GET as billing, POST as accept } from "../src/app/api/v1/practice/billing/route";
import { GET as list, POST as invite } from "../src/app/api/v1/onboarding/route";
import { POST as decide } from "../src/app/api/v1/onboarding/[id]/route";
import { POST as addLicence } from "../src/app/api/v1/attorneys/[id]/licences/route";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) }) as never;
const req = (token: string, body?: unknown) => new Request("http://x/", { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
const PASSWORD = "sample-password-1";
const LICENCE = { state: "AL", holder: "FAKE Attorney", number: "FAKE-0001", verifiedOn: "2026-01-02", via: "FAKE state bar lookup" };
let people = 0;
const lead = async (state = "AL") => {
  const l = await store.create({ name: "FAKE Signup Person", phone: `55503001${String(++people).padStart(2, "0")}`, email: "", bestTime: "", accidentType: "Car Accidents", date: new Date().toISOString().slice(0, 10), where: "", description: "", policeReport: "", injured: "yes", treatment: "", fault: "no", represented: "no", consentVersion: "2026-12-v1", consentText: "FAKE", source: { url: "", state, city: "", practice: "car-accidents", lang: "en", utm: {} } }, "website", { ip: "", userAgent: "" });
  await store.setStatus(l.id, "qualified", "t");
  return l.id;
};
const refer = async (firmId: string, state?: string) => store.refer(await lead(state), firmId, "t", { fields: null, method: "portal", note: "" });

async function signUp(email: string) {
  const made = await (await invite(req("dev-token", { firm: "FAKE Signup Firm", name: "FAKE Owner", email }))).json();
  await join(req("", { token: made.token, password: PASSWORD }));
  const token = (await (await login(new Request("http://x/", { method: "POST", body: JSON.stringify({ email, password: PASSWORD }) }))).json()).token as string;
  return { id: made.attorneyId as string, token };
}
const acceptTermsInPortal = async (f: { id: string; token: string }) => {
  const terms = parseTerms({ effectiveOn: new Date().toISOString().slice(0, 10), leadFeeCents: 10000 }, f.id, Date.now());
  assert.equal(typeof terms, "object", JSON.stringify(terms));
  addTerms(f.id, (terms as { value?: never }).value ?? (terms as never), "staff-1");
  const v = (await (await billing(req(f.token))).json()).versions[0];
  assert.equal((await accept(req(f.token, { version: v.version, hash: v.hash }))).status, 200);
};

test("only an admin invites, and an email is used once", async () => {
  const body = { firm: "FAKE X", name: "FAKE Y", email: "signup-once@example.com" };
  assert.equal((await invite(req("dev-agent-token", body))).status, 403);
  assert.equal((await list(req("dev-agent-token"))).status, 403);
  assert.equal((await invite(req("dev-token", body))).status, 201);
  assert.equal((await invite(req("dev-token", body))).status, 409);
});

test("no leads until coverage is approved and terms are accepted", async () => {
  const f = await signUp("signup-owner@example.com");
  assert.equal((await step(req(f.token, { step: "profile", firm: "FAKE Signup Firm", contactName: "FAKE Owner", phone: "5550100196", email: "office@example.com" }))).status, 200);
  assert.equal((await step(req(f.token, { step: "coverage", states: ["AL"], languages: ["en"], accidentTypes: [] }))).status, 422); // All types must be said
  assert.equal((await step(req(f.token, { step: "coverage", states: ["AL"], languages: ["en"], allAccidentTypes: true }))).status, 200);
  assert.deepEqual((await store.attorney(f.id))!.states, []); // asking changes nothing
  await acceptTermsInPortal(f);
  assert.equal(await refer(f.id), "not_a_match");

  const [row] = (await (await list(req("dev-token"))).json()).firms.filter((x: { attorneyId: string }) => x.attorneyId === f.id);
  assert.equal((await decide(req("dev-agent-token", { approve: true, requestedAt: row.request.requestedAt }), ctx(f.id))).status, 403);
  assert.equal((await decide(req("dev-token", { approve: true, requestedAt: "2000-01-01" }), ctx(f.id))).status, 409);
  assert.equal((await decide(req("dev-token", { approve: true, requestedAt: row.request.requestedAt }), ctx(f.id))).status, 422); // no licence
  assert.equal((await decide(req("dev-token", { approve: true, requestedAt: row.request.requestedAt, licences: [{ ...LICENCE, verifiedOn: "2999-01-01" }] }), ctx(f.id))).status, 422);
  assert.equal((await decide(req("dev-token", { approve: true, requestedAt: row.request.requestedAt, licences: [LICENCE] }), ctx(f.id))).status, 200);
  assert.equal(typeof (await refer(f.id)), "object");
  assert.equal((await step(req(f.token, { step: "coverage", states: ["FL"], languages: ["en"], allAccidentTypes: true }))).status, 409);
  // A rename after approval waits for an admin; the old name stays in use.
  assert.equal((await step(req(f.token, { step: "profile", firm: "FAKE Other Name", contactName: "FAKE Owner", phone: "5550100198", email: "office@example.com" }))).status, 200);
  assert.equal((await store.attorney(f.id))!.firm, "FAKE Signup Firm");
  const change = onboardingOf(f.id)!.profileChange!;
  assert.equal((await decide(req("dev-agent-token", { profile: true, approve: true, requestedAt: change.requestedAt }), ctx(f.id))).status, 403);
  assert.equal((await decide(req("dev-token", { profile: true, approve: true, requestedAt: "2000-01-01" }), ctx(f.id))).status, 409);
  assert.equal((await decide(req("dev-token", { profile: true, approve: true, requestedAt: change.requestedAt }), ctx(f.id))).status, 200);
  assert.equal((await store.attorney(f.id))!.firm, "FAKE Other Name");
  await step(req(f.token, { step: "2fa" }));
  assert.equal(status(onboardingOf(f.id)!).done, true);
});

test("approved coverage without accepted terms still receives nothing; a sent-back request can be redone", async () => {
  const f = await signUp("signup-second@example.com");
  const ask = () => step(req(f.token, { step: "coverage", states: ["AL"], languages: ["en"], accidentTypes: ["car-accidents"] }));
  await ask();
  const when = () => onboardingOf(f.id)!.request!.requestedAt;
  assert.equal((await decide(req("dev-token", { approve: false, requestedAt: when() }), ctx(f.id))).status, 422);
  assert.equal((await decide(req("dev-token", { approve: false, note: "FAKE only one state", requestedAt: when() }), ctx(f.id))).status, 200);
  assert.equal((await (await mine(req(f.token))).json()).onboarding.changesNote, "FAKE only one state");
  await ask();
  await decide(req("dev-token", { approve: true, requestedAt: when(), licences: [LICENCE] }), ctx(f.id));
  assert.equal(await refer(f.id), "no_terms");
});

test("a new firm covering a state with no checked licence gets nothing, by router or by hand", async () => {
  const f = await signUp("signup-unlicensed@example.com");
  await acceptTermsInPortal(f);
  await store.updateAttorney(f.id, { states: ["MS"], languages: ["en"] }, "staff-1"); // coverage set outside the sign-up approval
  assert.equal(await refer(f.id, "MS"), "no_license");
  const id = await lead("MS");
  await store.setStatus(id, "new", "t");
  await processLead(id);
  assert.equal((await store.referrals(id)).some((r) => r.attorneyId === f.id), false);
  const sent = await send(req("dev-token", { attorneyId: f.id }), ctx(await lead("MS")));
  assert.deepEqual([sent.status, (await sent.json()).error], [409, "attorney_not_licensed"]);
});

test("a licence covers only its own state", async () => {
  const f = await signUp("signup-onestate@example.com");
  await step(req(f.token, { step: "coverage", states: ["AL"], languages: ["en"], allAccidentTypes: true }));
  await decide(req("dev-token", { approve: true, requestedAt: onboardingOf(f.id)!.request!.requestedAt, licences: [LICENCE] }), ctx(f.id));
  await acceptTermsInPortal(f);
  assert.equal(profileOf(f.id).licenseVerified, true);
  await store.updateAttorney(f.id, { states: ["AL", "MS"] }, "staff-1");
  assert.equal(typeof (await refer(f.id)), "object");
  assert.equal(await refer(f.id, "MS"), "no_license");
  assert.equal((await addLicence(req("dev-agent-token", { ...LICENCE, state: "MS" }), ctx(f.id))).status, 403);
  assert.equal((await addLicence(req("dev-token", { ...LICENCE, state: "MS" }), ctx(f.id))).status, 201);
  assert.equal(typeof (await refer(f.id, "MS")), "object");
});

test("done means it receives: a signed-up, approved firm gets an automatic lead in its licensed state", async () => {
  const f = await signUp("signup-routed@example.com");
  const profile = (email: string) => step(req(f.token, { step: "profile", firm: "FAKE Routed Firm", contactName: "FAKE Owner", phone: "5550100199", email }));
  assert.equal((await profile("signup-owner@example.com")).status, 422); // another firm's login
  assert.equal((await profile("signup-routed@example.com")).status, 200);
  await step(req(f.token, { step: "coverage", states: ["SC"], languages: ["en"], allAccidentTypes: true }));
  await decide(req("dev-token", { approve: true, requestedAt: onboardingOf(f.id)!.request!.requestedAt, licences: [{ ...LICENCE, state: "SC" }] }), ctx(f.id));
  await acceptTermsInPortal(f);
  await step(req(f.token, { step: "2fa" }));
  assert.equal(status(onboardingOf(f.id)!).done, true);
  const id = await lead("SC");
  await store.setStatus(id, "new", "t");
  const routed = await processLead(id);
  assert.deepEqual([routed?.queue, routed?.attorneyId], ["", f.id]);
});

test("the licence rule is for every firm: one added by hand gets nothing, by router or by hand, until it is recorded", async () => {
  const a = await store.createAttorney({ firm: "FAKE Hand Added", contactName: "", phone: "", email: "", states: ["NC"], cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "" }, "staff-1");
  const terms = parseTerms({ effectiveOn: new Date().toISOString().slice(0, 10), leadFeeCents: 10000 }, a.id, Date.now()) as never;
  const t = addTerms(a.id, terms, "staff-1");
  addAcceptance({ attorneyId: a.id, version: t.version, memberId: "t", ip: "", userAgent: "t", textHash: textHash(t) });
  setProfile(a.id, { ...profileOf(a.id), licenseVerified: true }); // even with the old single flag set
  assert.equal(await refer(a.id, "NC"), "no_license");
  const id = await lead("NC");
  await store.setStatus(id, "new", "t");
  assert.equal((await processLead(id))?.attorneyId, "");
  assert.equal((await addLicence(req("dev-token", { ...LICENCE, state: "NC", number: "" }), ctx(a.id))).status, 422);
  assert.equal((await addLicence(req("dev-token", { ...LICENCE, state: "NC" }), ctx(a.id))).status, 201);
  assert.equal(typeof (await refer(a.id, "NC")), "object");
});

test("the sample firms carry clearly fake licenses", () => {
  for (const f of SAMPLE_ATTORNEYS) for (const state of f.states) assert.match(licencesOf(f.id).find((l) => l.state === state)!.number, /^SAMPLE-/);
});
