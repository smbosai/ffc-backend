// Firm self-signup: nothing is received until an admin approves the coverage AND the terms are accepted.
import { test } from "node:test";
import assert from "node:assert/strict";
delete process.env.FFC_LEADS_DATABASE_URL;
import { store } from "../src/lib/store";
import { addTerms, parseTerms } from "../src/lib/billing/terms";
import { onboardingOf, status } from "../src/lib/practice/onboarding";
import { POST as login } from "../src/app/api/v1/practice/login/route";
import { POST as join } from "../src/app/api/v1/practice/invites/accept/route";
import { GET as mine, POST as step } from "../src/app/api/v1/practice/onboarding/route";
import { GET as billing, POST as accept } from "../src/app/api/v1/practice/billing/route";
import { GET as list, POST as invite } from "../src/app/api/v1/onboarding/route";
import { POST as decide } from "../src/app/api/v1/onboarding/[id]/route";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) }) as never;
const req = (token: string, body?: unknown) => new Request("http://x/", { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
const PASSWORD = "sample-password-1";
const lead = async () => {
  const l = await store.create({ name: "FAKE Signup Person", phone: "5550100195", email: "", bestTime: "", accidentType: "Car Accidents", date: "", where: "", description: "", policeReport: "", injured: "yes", treatment: "", fault: "no", represented: "no", consentVersion: "2026-12-v1", consentText: "FAKE", source: { url: "", state: "AL", city: "", practice: "car-accidents", lang: "en", utm: {} } }, "website", { ip: "", userAgent: "" });
  await store.setStatus(l.id, "qualified", "t");
  return l.id;
};
const refer = async (firmId: string) => store.refer(await lead(), firmId, "t", { fields: null, method: "portal", note: "" });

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
  assert.equal((await decide(req("dev-token", { approve: true, requestedAt: row.request.requestedAt }), ctx(f.id))).status, 200);
  assert.equal(typeof (await refer(f.id)), "object");
  assert.equal((await step(req(f.token, { step: "coverage", states: ["FL"], languages: ["en"], allAccidentTypes: true }))).status, 409);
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
  await decide(req("dev-token", { approve: true, requestedAt: when() }), ctx(f.id));
  assert.equal(await refer(f.id), "no_terms");
});
