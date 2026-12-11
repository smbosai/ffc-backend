// "Receiving leads: ON / OFF" per firm.
import { acceptTerms } from "./terms-helper";
import { test } from "node:test";
import assert from "node:assert/strict";
delete process.env.FFC_LEADS_DATABASE_URL;
import { store } from "../src/lib/store";
import { POST as staffSwitch } from "../src/app/api/v1/attorneys/[id]/receiving/route";
import { POST as firmSwitch } from "../src/app/api/v1/practice/receiving/route";
import { POST as login } from "../src/app/api/v1/practice/login/route";
import { GET as list } from "../src/app/api/v1/practice/referrals/route";
import { POST as act } from "../src/app/api/v1/practice/referrals/[id]/route";
import { POST as accept } from "../src/app/api/v1/practice/invites/accept/route";
import { createFirstOwner } from "../src/lib/practice/store";
import { pauseOf } from "../src/lib/receiving";
import { processLead, setProfile, sweep } from "../src/lib/routing/router";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) }) as never;
const req = (token: string, body?: unknown) => new Request("http://x/", { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
const off = { on: false, reason: "capacity" };
const firm = async (n: string) => {
  const a = acceptTerms(await store.createAttorney({ firm: `FAKE ${n}`, contactName: "", phone: "", email: "", states: ["MS"], cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "" }, "t"));
  setProfile(a.id, { capacity: 20, licenseVerified: true });
  const email = `${n}@example.com`.toLowerCase();
  await accept(req("", { token: await createFirstOwner(a.id, email, "FAKE", "t"), password: "sample-password-1" }));
  const token = (await (await login(new Request("http://x/", { method: "POST", body: JSON.stringify({ email, password: "sample-password-1" }) }))).json()).token as string;
  return { a, token };
};
// Each fake person gets their own number and email: the same ones would link them into one case.
let people = 0;
const lead = async (name: string) => store.create({ name, phone: `555018${1000 + ++people}`, email: "", bestTime: "", accidentType: "Car Accidents", date: new Date().toISOString().slice(0, 10), where: "", description: "", policeReport: "", injured: "yes", treatment: "", fault: "no", represented: "no", consentVersion: "2026-12-v1", consentText: "FAKE", source: { url: "", state: "MS", city: "", practice: "car-accidents", lang: "en", utm: {} } }, "website", { ip: "", userAgent: "" });

test("pausing releases what is not acknowledged, keeps what is, and the firm is never picked or offered", async () => {
  const one = await firm("PauseOne");
  const kept = await lead("FAKE Kept"), pending = await lead("FAKE Pending");
  await processLead(kept.id); await processLead(pending.id);
  const keptRef = (await store.referrals(kept.id))[0];
  assert.equal((await act(req(one.token, { action: "acknowledge" }), ctx(keptRef.id))).status, 200);
  const two = await firm("PauseTwo");

  assert.equal((await staffSwitch(req("dev-agent-token", off), ctx(one.a.id))).status, 403);
  assert.equal((await staffSwitch(req(one.token, off), ctx(one.a.id))).status, 401);
  assert.equal((await staffSwitch(req("dev-token", { on: false }), ctx(one.a.id))).status, 422); // a reason is required
  const res = await staffSwitch(req("dev-token", { ...off, note: "FAKE internal note" }), ctx(one.a.id));
  assert.deepEqual([res.status, (await res.json()).released], [200, 1]);

  assert.deepEqual((await store.referrals(pending.id)).map((r) => r.attorneyId), [one.a.id, two.a.id]); // moved on at once
  assert.equal((await store.referrals(kept.id))[0].outcome, "accepted");
  const seen = await (await list(req(one.token))).json();
  assert.deepEqual(seen.referrals.map((r: { id: string }) => r.id), [keptRef.id]); // still signed in, still has its own
  assert.deepEqual([seen.receiving, seen.pausedBy], [false, "ffc"]);
  assert.equal(JSON.stringify(seen).includes("internal note"), false);

  const next = await lead("FAKE Next");
  assert.equal((await store.matches(next)).some((a) => a.id === one.a.id), false);
  await processLead(next.id);
  assert.equal((await store.referrals(next.id))[0].attorneyId, two.a.id);
  assert.equal(await store.refer(next.id, one.a.id, "dev", { fields: null, method: "manual", note: "" }), "paused");

  assert.equal((await firmSwitch(req(one.token, { on: true }))).status, 403); // an owner cannot lift an FFC pause
  assert.equal((await firmSwitch(req(one.token, off))).status, 403);
  assert.equal((await staffSwitch(req("dev-token", { on: true }), ctx(one.a.id))).status, 200);
  assert.equal(pauseOf(one.a.id), null);
});

test("an owner can pause and resume their own firm; the resume date turns it back on", async () => {
  const three = await firm("PauseThree");
  const soon = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  assert.equal((await firmSwitch(req(three.token, { ...off, resumeOn: "2001-01-01" }))).status, 422);
  assert.equal((await firmSwitch(req(three.token, { ...off, resumeOn: soon }))).status, 200);
  assert.equal(pauseOf(three.a.id)?.by, "firm");
  assert.equal((await firmSwitch(req(three.token, { on: true }))).status, 200);
  await firmSwitch(req(three.token, { ...off, resumeOn: soon }));
  assert.equal(pauseOf(three.a.id, Date.now() + 3 * 86_400_000), null);
  await sweep(Date.now() + 3 * 86_400_000, true);
  assert.equal(pauseOf(three.a.id), null);
});
