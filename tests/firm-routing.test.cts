// Business hours, vacation, caps, the weighted pick and the coverage gap report.
import { test } from "node:test";
import assert from "node:assert/strict";
delete process.env.FFC_LEADS_DATABASE_URL;
import { store } from "../src/lib/store";
import { intake } from "../src/lib/intake";
import { candidates, processLead, setProfile, pauseFirm, resumeFirm } from "../src/lib/routing/router";
import { DEFAULT_SCHEDULE, closedNow, parseSchedule, scheduleChanges, setSchedule, type Schedule } from "../src/lib/routing/schedule";
import { FLOOR_WEIGHT, NEUTRAL_WEIGHT, scoreOf } from "../src/lib/routing/score";
import { gapCsv, gapReport } from "../src/lib/routing/gaps";
import { firmCard } from "../src/lib/routing/firm-card";
import { GET as gaps } from "../src/app/api/v1/gaps/route";
import { GET as adminCard, POST as adminSave } from "../src/app/api/v1/attorneys/[id]/schedule/route";
import { POST as ownerSave } from "../src/app/api/v1/practice/schedule/route";
import type { Referral } from "../src/lib/types";
import { acceptTerms } from "./terms-helper";

const at = (iso: string) => Date.parse(iso);
const weekdays: Schedule = { ...DEFAULT_SCHEDULE, always: false };
let n = 0;
async function newFirm(state: string, over: { terms?: boolean; name?: string } = {}) {
  const a = await store.createAttorney({ firm: over.name ?? `FAKE ${state} ${++n}`, contactName: "x", phone: "5550100001", email: "f@example.com", states: [state], cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "" }, "t");
  setProfile(a.id, { capacity: 99, licenseVerified: true });
  return over.terms === false ? a : acceptTerms(a);
}
async function newLead(state: string, extra: object = {}) {
  const r = await intake({ name: "FAKE Person", phone: `555010${String(1000 + ++n)}`, email: "person@example.com", consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", date: new Date().toISOString().slice(0, 10), injured: "yes", represented: "no", fault: "no", description: "SECRET-STORY", source: { url: "https://x.test/", state, practice: "car-accidents" }, ...extra }, "manual", { ip: "", userAgent: "", key: "" });
  assert.ok(r.ok);
  return r.lead;
}
const route = async (state: string) => (await processLead((await newLead(state)).id))!;

test("hours follow the firm's own clock, including vacation", () => {
  // 2026-12-10 is a Thursday. 14:00 UTC is 09:00 in New York and 08:00 in Chicago.
  assert.equal(closedNow(weekdays, at("2026-12-10T14:00:00Z")), null);
  assert.equal(closedNow({ ...weekdays, tz: "America/Chicago" }, at("2026-12-10T14:00:00Z")), "outside_hours");
  assert.equal(closedNow(weekdays, at("2026-12-10T22:00:00Z")), "outside_hours"); // 17:00 is closing time
  assert.equal(closedNow(weekdays, at("2026-12-12T15:00:00Z")), "outside_hours"); // Saturday
  assert.equal(closedNow(DEFAULT_SCHEDULE, at("2026-12-12T03:00:00Z")), null);
  assert.equal(closedNow({ ...DEFAULT_SCHEDULE, vacations: [{ from: "2026-12-10", to: "2026-12-11" }] }, at("2026-12-12T04:00:00Z")), "vacation"); // still the 11th there
});

test("a schedule is validated; an owner cannot set caps", () => {
  const ok = { always: false, tz: "America/Chicago", days: weekdays.days, vacations: [], dailyCap: 3, monthlyCap: 40 };
  assert.equal(typeof parseSchedule(ok, DEFAULT_SCHEDULE, true), "object");
  for (const bad of [{ tz: "Mars/Base" }, { days: [] }, { days: Array(7).fill(null) }, { days: Array(7).fill({ open: "17:00", close: "09:00" }) }, { vacations: [{ from: "2026-12-11", to: "2026-12-10" }] }, { vacations: [{ from: "call John", to: "x" }] }, { dailyCap: -1 }, { monthlyCap: 1.5 }])
    assert.equal(typeof parseSchedule({ ...ok, ...bad }, DEFAULT_SCHEDULE, true), "string", JSON.stringify(bad));
  assert.equal(parseSchedule(ok, DEFAULT_SCHEDULE, false), "caps_are_set_by_ffc");
  const own = parseSchedule({ ...ok, dailyCap: undefined, monthlyCap: undefined }, { ...DEFAULT_SCHEDULE, dailyCap: 7 }, false) as Schedule;
  assert.equal(own.dailyCap, 7);
  assert.match(scheduleChanges(DEFAULT_SCHEDULE, own), /hours: 24\/7 -> Mon 09:00-17:00/);
});

test("the router skips a firm that is closed, away or at a cap, and no eligible firm still means the staff queue", async () => {
  const a = await newFirm("FL"), lead = await newLead("FL");
  const open = async () => (await candidates(lead)).some((x) => x.id === a.id);
  assert.equal(await open(), true);
  setSchedule(a.id, { ...DEFAULT_SCHEDULE, vacations: [{ from: "2026-01-01", to: "2099-01-01" }] });
  assert.equal(await open(), false);
  const queued = await route("FL");
  assert.equal(queued.queue, "no_eligible_firm");
  assert.equal((await store.referrals(queued.leadId)).length, 0);
  for (const cap of [{ dailyCap: 1 }, { monthlyCap: 1 }]) {
    const f = await newFirm(cap.dailyCap ? "GA" : "TN");
    setSchedule(f.id, { ...DEFAULT_SCHEDULE, ...cap });
    const state = f.states[0];
    assert.equal((await route(state)).attorneyId, f.id);
    assert.equal((await route(state)).queue, "no_eligible_firm", JSON.stringify(cap));
    assert.match((await firmCard(f.id)).skippedBecause.join(), /cap reached/);
  }
});

const ref = (i: number, minsAgo: number, outcome: Referral["outcome"], ackAfterMin: number | null, now: number) => ({
  r: { id: `r${i}`, sentAt: new Date(now - minsAgo * 60_000).toISOString(), outcome } as Referral,
  st: { acknowledgedAt: ackAfterMin === null ? null : new Date(now - (minsAgo - ackAfterMin) * 60_000).toISOString(), revokedAt: null },
});

test("score: neutral until there is enough data, then acknowledge rate, speed and signed rate, never under the floor", () => {
  const now = Date.now();
  const few = Array.from({ length: 9 }, (_, i) => ref(i, 100, "expired", null, now));
  assert.equal(scoreOf(few, now).weight, NEUTRAL_WEIGHT);
  assert.equal(scoreOf([...few, ref(9, 100, "expired", null, now)], now).weight, FLOOR_WEIGHT);
  const good = Array.from({ length: 10 }, (_, i) => ref(i, 100, i < 3 ? "signed" : "accepted", 3, now));
  const s = scoreOf(good, now);
  assert.deepEqual([s.ackRate, s.medianAckMin, s.signedRate, s.weight], [1, 3, 0.3, 0.95]);
  // still waiting, withdrawn by us, or older than 90 days: not the firm's doing
  assert.equal(scoreOf([ref(1, 5, "pending", null, now), ref(2, 100, "withdrawn", null, now), ref(3, 91 * 24 * 60, "expired", null, now)], now).offered, 0);
});

test("leads follow the weights, and the weakest firm still gets some", async () => {
  const strong = await newFirm("SC"), weak = await newFirm("SC");
  // History: ten quick acknowledgements for one, ten misses for the other.
  const { referralState } = await import("../src/lib/practice/referral-state");
  for (const [f, good] of [[strong, true], [weak, false]] as const)
    for (let i = 0; i < 10; i++) {
      const l = await newLead("SC");
      await store.setStatus(l.id, "qualified", "t");
      const r = await store.refer(l.id, f.id, "t", { fields: null, method: "portal", note: "" });
      assert.equal(typeof r, "object");
      const id = (r as Referral).id;
      if (good) { referralState(id).acknowledgedAt = new Date(Date.parse((r as Referral).sentAt) + 60_000).toISOString(); await store.setReferralOutcome(id, "signed", "t"); }
      else { referralState(id).revokedAt = new Date().toISOString(); await store.setReferralOutcome(id, "expired", "t"); }
    }
  const got: string[] = [];
  for (let i = 0; i < 12; i++) got.push((await route("SC")).attorneyId);
  const share = (id: string) => got.filter((x) => x === id).length;
  assert.ok(share(strong.id) >= 9, `strong ${share(strong.id)}`);
  assert.ok(share(weak.id) >= 1, `weak ${share(weak.id)}`);
});

test("coverage gaps: grouped, with trend and near misses, admin only, and no claimant details", async () => {
  const paused = await newFirm("AL", { name: "=FAKE Paused Firm" });
  await pauseFirm(paused.id, { by: "ffc", reason: "billing", note: "", resumeOn: "" }, "t");
  await newFirm("MS", { name: "FAKE Unsigned", terms: false });
  const al = [await newLead("AL"), await newLead("AL")];
  (await store.get(al[1].id))!.createdAt = new Date(Date.now() - 40 * 86_400_000).toISOString();
  await newLead("MS");
  await newLead("NC", { represented: "yes" }); // has a lawyer: not demand
  await newLead("LA", { source: { url: "https://x.test/", state: "LA", practice: "" }, accidentType: "" });
  const report = await gapReport();
  const g = report.groups.find((x) => x.state === "AL")!;
  assert.deepEqual([g.practice, g.language, g.total, g.last30, g.previous30], ["car-accidents", "en", 2, 1, 1]);
  assert.equal(g.leads[0].id, al[0].id);
  assert.deepEqual(g.nearMisses.map((m) => [m.blocker, m.leads]), [["paused", 2]]);
  assert.ok(!report.groups.some((x) => x.state === "NC"));
  assert.ok(report.unknown >= 1);
  const csv = gapCsv(report.groups);
  assert.match(csv, /"AL","Car Accidents","EN","2","1","1","'=FAKE Paused Firm: Paused \(2\)"/);
  const get = (token: string) => gaps(new Request("http://x/api/v1/gaps", { headers: token ? { authorization: `Bearer ${token}` } : {} }));
  assert.equal((await get("")).status, 401);
  assert.equal((await get("prc_x")).status, 401);
  assert.equal((await get("dev-agent-token")).status, 403);
  const body = await (await get("dev-token")).text();
  assert.doesNotMatch(body, /FAKE Person|555010|person@example|SECRET-STORY/);
  await resumeFirm(paused.id, "t");
  assert.ok(!(await gapReport()).groups.some((x) => x.state === "AL")); // covered again
});

test("schedule routes: admin for any firm, audited; agents and outsiders refused", async () => {
  const a = await newFirm("FL");
  const ctx = { params: Promise.resolve({ id: a.id }) };
  const req = (token: string, body?: object) => new Request("http://x/", { method: body ? "POST" : "GET", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const next = { always: true, tz: "America/Chicago", days: DEFAULT_SCHEDULE.days, vacations: [], dailyCap: 2, monthlyCap: 0 };
  assert.equal((await adminSave(req("", next), ctx)).status, 401);
  assert.equal((await adminSave(req("dev-agent-token", next), ctx)).status, 403);
  assert.equal((await adminCard(req("dev-agent-token"), ctx)).status, 403);
  assert.equal((await ownerSave(req("dev-token", next))).status, 401); // a staff token is not a firm member
  assert.equal((await adminSave(req("dev-token", next), ctx)).status, 200);
  const card = await (await adminCard(req("dev-token"), ctx)).json();
  assert.equal(card.schedule.dailyCap, 2);
  assert.equal(card.score.weight, NEUTRAL_WEIGHT);
  const e = (await store.activity({ attorneyId: a.id }, 50)).find((x) => x.action === "firm.schedule_changed")!;
  assert.match(e.detail.changes, /daily cap: none -> 2/);
});

test("an empty coverage list reads as all of them, not none", async () => {
  const { firmAudit } = await import("../src/lib/firm-audit");
  const a = await newFirm("FL");
  assert.match(firmAudit({ ...a, accidentTypes: ["car-accidents"], cities: ["Miami"] }, { accidentTypes: [], cities: [] }).changes, /accidentTypes: car-accidents -> All types; cities: Miami -> All cities|cities: Miami -> All cities; accidentTypes: car-accidents -> All types/);
});
