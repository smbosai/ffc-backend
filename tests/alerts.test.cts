// Firm alerts: no personal details, a one-time link that never acknowledges, and one ladder per referral.
import { acceptTerms } from "./terms-helper";
import { test } from "node:test";
import assert from "node:assert/strict";
delete process.env.FFC_LEADS_DATABASE_URL;
delete process.env.FFC_FIRM_SMS;
import { store } from "../src/lib/store";
import { outbox } from "../src/lib/alerts/notifier";
import { DEFAULT_PREFS, onDuty } from "../src/lib/alerts/prefs";
import { spendLink, makeLink } from "../src/lib/alerts/links";
import { alertAssigned, sweepAlerts, waitingOnFirms } from "../src/lib/alerts/ladder";
import { createFirstOwner } from "../src/lib/practice/store";
import { referralState } from "../src/lib/practice/referral-state";
import { autoAssignOn, sweep } from "../src/lib/routing/router";
import { POST as login } from "../src/app/api/v1/practice/login/route";
import { POST as join } from "../src/app/api/v1/practice/invites/accept/route";
import { POST as open } from "../src/app/api/v1/practice/open/route";
import { POST as setPrefs } from "../src/app/api/v1/practice/alerts/route";
import { GET as staffAlerts, POST as setTimes } from "../src/app/api/v1/alerts/route";
import { POST as send } from "../src/app/api/v1/leads/[id]/referrals/route";
import type { Referral } from "../src/lib/types";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) }) as never;
const req = (token: string, body?: unknown) => new Request("http://x/", { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
const PASSWORD = "sample-password-1";
const MIN = 60_000;
let n = 0;

async function firm() {
  const k = ++n;
  const a = acceptTerms(await store.createAttorney({ firm: `FAKE Alert Firm ${k}`, contactName: "", phone: "", email: "", states: ["SC"], cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "" }, "t"));
  const email = `alert-owner${k}@example.com`;
  await join(req("", { token: await createFirstOwner(a.id, email, "FAKE Owner", "staff-1"), password: PASSWORD }));
  const token = (await (await login(new Request("http://x/", { method: "POST", body: JSON.stringify({ email, password: PASSWORD }) }))).json()).token as string;
  return { id: a.id, token, email };
}
let people = 0; // a different fake person each time: one person goes to one firm at a time
async function lead() {
  const p = String(++people).padStart(2, "0");
  const l = await store.create({ name: `FAKE Alerted Person ${p}`, phone: `55502001${p}`, email: `alerted-person${p}@example.com`, bestTime: "", accidentType: "Car Accidents", date: "", where: "FAKE Road", description: "FAKE private words", policeReport: "", injured: "yes", treatment: "", fault: "no", represented: "no", consentVersion: "2026-12-v1", consentText: "FAKE", source: { url: "", state: "SC", city: "", practice: "car-accidents", lang: "en", utm: {} } }, "website", { ip: "", userAgent: "" });
  await store.setStatus(l.id, "qualified", "t");
  return l.id;
}
const refer = async (firmId: string) => (await (await send(req("dev-token", { attorneyId: firmId }), ctx(await lead()))).json()).referral as Referral;
const toFirm = (id: string) => outbox().filter((m) => m.attorneyId === id && m.audience === "firm");
const tokenIn = (text: string) => /#o=([\w.-]+)/.exec(text)![1];

test("an alert names only the type and state, and its link works once, for one member, without acknowledging", async () => {
  const f = await firm(), other = await firm();
  const r = await refer(f.id);
  const [m] = toFirm(f.id);
  assert.equal(m.to, f.email);
  assert.match(m.text, /New Car Accidents lead in SC\. Open: /);
  assert.equal(m.text.match(/Alerted|55502001|alerted-person|private words|FAKE Road/), null);
  const token = tokenIn(m.text);
  assert.equal((await open(req("", { token }))).status, 401);
  assert.equal((await open(req(other.token, { token }))).status, 410); // someone else's link
  const first = await open(req(f.token, { token }));
  assert.deepEqual([first.status, (await first.json()).referralId], [200, r.id]);
  assert.equal((await open(req(f.token, { token }))).status, 410);
  assert.equal(referralState(r.id).acknowledgedAt, null);
  assert.equal(spendLink(`${token}x`, "anyone"), null);
  const old = tokenIn(makeLink(r.id, "m1", Date.now() - 16 * MIN));
  assert.equal(spendLink(old, "m1"), null);
});

test("reminder at 5, staff alert at 10; a hand-sent referral is never taken away", async () => {
  const f = await firm();
  const r = await refer(f.id);
  const start = Date.parse(r.sentAt);
  const count = () => [toFirm(f.id).length, outbox().filter((m) => m.attorneyId === f.id && m.audience === "staff").length];
  await sweepAlerts(start + 4 * MIN); assert.deepEqual(count(), [1, 0]);
  await sweepAlerts(start + 5 * MIN); await sweepAlerts(start + 6 * MIN); assert.deepEqual(count(), [2, 0]);
  await sweep(start + 11 * MIN, true); await sweep(start + 12 * MIN, true); assert.deepEqual(count(), [2, 1]);
  await sweep(start + 60 * MIN, true);
  assert.equal((await store.referral(r.id))!.outcome, "pending");
  assert.ok((await waitingOnFirms()).some((w) => w.referralId === r.id && !w.autoReassign));
});

test("a router assignment moves on at 15 minutes; an answered one leaves the ladder", async () => {
  const f = await firm();
  const r = await refer(f.id);
  await store.setReferralOutcome(r.id, "accepted", "t");
  await sweepAlerts(Date.parse(r.sentAt) + 20 * MIN);
  assert.equal(toFirm(f.id).length, 1);
  assert.equal((await waitingOnFirms()).some((w) => w.referralId === r.id), false);

  const id = await lead();
  const routed = (await store.refer(id, f.id, "system:router", { fields: null, method: "portal", note: "" })) as Referral;
  await alertAssigned(routed);
  await sweep(Date.parse(routed.sentAt) + 14 * MIN, true);
  assert.equal((await store.referral(routed.id))!.outcome, "pending");
  await sweep(Date.parse(routed.sentAt) + 16 * MIN, true);
  assert.equal((await store.referral(routed.id))!.outcome, "expired");
});

test("on-duty hours decide who is told; if nobody is, the owners still are; texts stay off", async () => {
  const noon = Date.parse("2026-12-09T17:00:00Z"); // Wednesday, noon in New York
  assert.equal(onDuty({ ...DEFAULT_PREFS, from: "09:00", to: "17:00" }, noon), true);
  assert.equal(onDuty({ ...DEFAULT_PREFS, from: "13:00", to: "17:00" }, noon), false);
  assert.equal(onDuty({ ...DEFAULT_PREFS, days: [2], from: "22:00", to: "13:00" }, noon), true); // Tuesday's night shift
  assert.equal(onDuty({ ...DEFAULT_PREFS, days: [] }, noon), false);

  const f = await firm();
  const saved = await setPrefs(req(f.token, { ...DEFAULT_PREFS, email: false, sms: true, phone: "(555) 010-0191", days: [] }));
  assert.equal(saved.status, 200);
  await refer(f.id);
  assert.deepEqual(toFirm(f.id).map((m) => [m.channel, m.to]), [["email", f.email]]);
  assert.equal((await setPrefs(req(f.token, { ...DEFAULT_PREFS, sms: true, phone: "12" }))).status, 422);
});

test("only admins see the outbox or change the timings, which must be in order", async () => {
  assert.deepEqual((await (await staffAlerts(req("dev-agent-token"))).json()).outbox, []);
  assert.equal((await setTimes(req("dev-agent-token", { remindMin: 1, staffMin: 2, reassignMin: 3 }))).status, 403);
  assert.equal((await setTimes(req("dev-token", { remindMin: 10, staffMin: 5, reassignMin: 15 }))).status, 422);
  assert.equal((await setTimes(req("dev-token", { remindMin: 2, staffMin: 4, reassignMin: 20 }))).status, 200);
  const f = await firm();
  const r = await refer(f.id);
  await sweepAlerts(Date.parse(r.sentAt) + 2 * MIN);
  assert.equal(toFirm(f.id).length, 2);
  await setTimes(req("dev-token", { remindMin: 5, staffMin: 10, reassignMin: 15 }));
});

test("with auto-assign off the sweeper still reminds and alerts staff, but never moves a lead", async () => {
  const f = await firm();
  const id = await lead();
  const routed = (await store.refer(id, f.id, "system:router", { fields: null, method: "portal", note: "" })) as Referral;
  await alertAssigned(routed);
  assert.equal(autoAssignOn(), false); // the test runner is not a dev server
  assert.equal(await sweep(Date.parse(routed.sentAt) + 60 * MIN), 0);
  assert.equal((await store.referral(routed.id))!.outcome, "pending");
  assert.equal(outbox().filter((m) => m.attorneyId === f.id && m.kind === "staff_alert").length, 1);
  assert.equal(toFirm(f.id).length, 2);
});
