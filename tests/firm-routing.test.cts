// Business hours, vacation, caps, the weighted pick and the coverage gap report.
import { test } from "node:test";
import assert from "node:assert/strict";
delete process.env.FFC_LEADS_DATABASE_URL;
import { store } from "../src/lib/store";
import { intake } from "../src/lib/intake";
import { candidates, processLead, setProfile, pauseFirm, resumeFirm, release, reprocess, sweep, WAITING } from "../src/lib/routing/router";
import { DEFAULT_SCHEDULE, closedNow, localTime, opensAt, parseSchedule, scheduleChanges, setSchedule, type Schedule } from "../src/lib/routing/schedule";
import { FLOOR_WEIGHT, NEUTRAL_WEIGHT, scoreOf, signedCounts, signedFullMarks } from "../src/lib/routing/score";
import { gapCsv, gapReport } from "../src/lib/routing/gaps";
import { firmCard } from "../src/lib/routing/firm-card";
import { GET as gaps } from "../src/app/api/v1/gaps/route";
import { GET as adminCard, POST as adminSave } from "../src/app/api/v1/attorneys/[id]/schedule/route";
import { warmCalls, warmScript } from "../src/lib/routing/warm-calls";
import { POST as warmDone } from "../src/app/api/v1/leads/[id]/warm-call/route";
import { POST as cancelRoute } from "../src/app/api/v1/leads/[id]/cancel-auto-assign/route";
import { POST as outcomeRoute } from "../src/app/api/v1/leads/[id]/outcome/route";
import { PATCH as patchLead } from "../src/app/api/v1/leads/[id]/route";
import { POST as referRoute } from "../src/app/api/v1/leads/[id]/referrals/route";
import { POST as ownerSave } from "../src/app/api/v1/practice/schedule/route";
import type { Referral } from "../src/lib/types";
import { thread } from "../src/lib/messaging/threads";
import { STOP_NOTICE } from "../src/lib/messaging/stop-notice";
import { acceptTerms } from "./terms-helper";

const at = (iso: string) => Date.parse(iso);
const weekdays: Schedule = { ...DEFAULT_SCHEDULE, always: false };
let n = 0;
async function newFirm(state: string, over: { terms?: boolean; name?: string; alone?: boolean } = {}) {
  if (over.alone) for (const x of await store.attorneys()) if (x.states.includes(state)) await store.updateAttorney(x.id, { active: false }, "t"); // earlier tests' firms
  const a = await store.createAttorney({ firm: over.name ?? `FAKE ${state} ${++n}`, contactName: "x", phone: "5550100001", email: "f@example.com", states: [state], cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "" }, "t");
  setProfile(a.id, { capacity: 99, licenseVerified: true });
  return over.terms === false ? a : acceptTerms(a);
}
async function newLead(state: string, extra: object = {}) {
  const r = await intake({ name: "FAKE Person", phone: `555010${String(1000 + ++n)}`, email: `person${n}@example.com`, consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", date: new Date().toISOString().slice(0, 10), injured: "yes", represented: "no", fault: "no", description: "SECRET-STORY", source: { url: "https://x.test/", state, practice: "car-accidents" }, ...extra }, "manual", { ip: "", userAgent: "", key: "" });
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
  r: { id: `r${i}`, sentBy: "system:router", sentAt: new Date(now - minsAgo * 60_000).toISOString(), outcome } as Referral,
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
      const r = await store.refer(l.id, f.id, "system:router", { fields: null, method: "portal", note: "" });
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
  assert.equal(g.tiers.high + g.tiers.medium + g.tiers.low + g.tiers.none, g.total);
  assert.equal(g.tiers.medium, 2); // injured, car crash, no treatment reported
  assert.doesNotMatch(gapCsv(report.groups), /High|Medium|\bLow\b/); // internal: not in the export
  assert.deepEqual(g.nearMisses.map((m) => [m.blocker, m.leads]), [["paused", 2]]);
  assert.ok(!report.groups.some((x) => x.state === "NC"));
  assert.ok(report.unknown >= 1);
  const csv = gapCsv(report.groups);
  assert.match(csv, /"AL","Car Accidents","EN","2","1","1","0","'=FAKE Paused Firm: Paused \(2\)"/);
  const get = (token: string) => gaps(new Request("http://x/api/v1/gaps", { headers: token ? { authorization: `Bearer ${token}` } : {} }));
  assert.equal((await get("")).status, 401);
  assert.equal((await get("prc_x")).status, 401);
  assert.equal((await get("dev-agent-token")).status, 403);
  const body = await (await get("dev-token")).text();
  assert.doesNotMatch(body, /FAKE Person|555010|person\d*@example|SECRET-STORY/);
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

test("a hand-sent referral never counts against acknowledging; once acknowledged its outcome counts", () => {
  const now = Date.now();
  const manual = (i: number, outcome: Referral["outcome"], ack: number | null) => { const x = ref(i, 100, outcome, ack, now); return { ...x, r: { ...x.r, sentBy: "dev" } }; };
  const s = scoreOf([manual(1, "pending", null), manual(2, "declined", null), manual(3, "signed", 40)], now);
  assert.deepEqual([s.offered, s.ackRate, s.medianAckMin, s.signedRate], [0, null, null, 1]);
});

test("a decline costs half what silence costs, and that share is a setting", () => {
  const now = Date.now();
  const ten = (outcome: Referral["outcome"]) => scoreOf(Array.from({ length: 10 }, (_, i) => ref(i, 100, outcome, null, now)), now).weight;
  assert.equal(ten("expired"), FLOOR_WEIGHT);
  assert.equal(ten("declined"), 0.25); // half of the 0.5 for answering
  process.env.FFC_ROUTING_DECLINE_PENALTY = "0";
  assert.equal(ten("declined"), 0.5);
  delete process.env.FFC_ROUTING_DECLINE_PENALTY;
});

test("the signed rate is out of the weight in production until switched on", () => {
  const now = Date.now();
  const never = Array.from({ length: 10 }, (_, i) => ref(i, 100, "accepted", 3, now));
  const env = process.env as Record<string, string | undefined>;
  assert.equal(signedCounts(), true);
  assert.equal(scoreOf(never, now).weight, 0.7);
  env.NODE_ENV = "production";
  assert.equal(signedCounts(), false);
  assert.equal(scoreOf(never, now).weight, 0.93); // acknowledge rate and speed only
  env.FFC_ROUTING_SIGNED_WEIGHT = "on";
  assert.equal(signedCounts(), true);
  delete env.FFC_ROUTING_SIGNED_WEIGHT;
  delete env.NODE_ENV;
});

test("a lead every firm turned down is a gap", async () => {
  const f = await newFirm("NC", { alone: true });
  const r = await route("NC");
  assert.equal(r.attorneyId, f.id);
  const [x] = await store.referrals(r.leadId);
  await release(x.id, r.leadId, "declined");
  const g = (await gapReport()).groups.find((x) => x.state === "NC");
  assert.ok(g?.leads.some((l) => l.id === r.leadId));
  assert.equal(g!.turnedDown, 1);
  assert.match(gapCsv([g!]), /"Turned down by all"/);
});

// A firm shut now that opens tomorrow: a one-day vacation, today.
const shutToday = (): Schedule => { const d = localTime(Date.now(), "America/New_York").date; return { ...DEFAULT_SCHEDULE, vacations: [{ from: d, to: d }] }; };

test("opening time: the next open minute on the firm's clock, and nothing past the hold limit", () => {
  // Friday 23:00 in New York; weekdays 08:00-17:00 -> Monday 08:00 (13:00 UTC).
  const early: Schedule = { ...weekdays, days: weekdays.days.map((d) => d && { open: "08:00", close: "17:00" }) };
  assert.equal(new Date(opensAt(early, at("2026-12-12T04:00:00Z"))!).toISOString(), "2026-12-14T13:00:00.000Z");
  assert.equal(opensAt({ ...DEFAULT_SCHEDULE, vacations: [{ from: "2026-12-10", to: "2026-12-30" }] }, at("2026-12-10T15:00:00Z")), null);
});

test("closed firms: the lead waits, then the sweeper assigns it at opening", async (t) => {
  const f = await newFirm("TN", { alone: true });
  setSchedule(f.id, shutToday());
  const r = await route("TN");
  assert.equal(r.queue, WAITING);
  const opens = Date.parse(r.retryAt!);
  assert.equal(localTime(opens, "America/New_York").time, "00:00");
  await reprocess(r.leadId); // new answers meanwhile must not lose the retry
  assert.equal(r.queue, WAITING);
  await sweep(opens - 60_000, true);
  assert.equal((await store.referrals(r.leadId)).length, 0);
  t.mock.timers.enable({ apis: ["Date"], now: opens }); // so the referral is sent "at opening", not long ago
  await sweep(opens, true);
  const refs = await store.referrals(r.leadId);
  assert.deepEqual(refs.map((x) => x.attorneyId), [f.id]);
  assert.equal(r.queue, "");
  await sweep(opens + 60_000, true);
  assert.equal((await store.referrals(r.leadId)).length, 1);
});

test("looking at a waiting lead is not acting on it", async (t) => {
  const f = await newFirm("LA", { alone: true });
  setSchedule(f.id, shutToday());
  const r = await route("LA");
  await store.record({ leadId: r.leadId, actor: "dev", action: "lead.viewed", detail: {} });
  const opens = Date.parse(r.retryAt!);
  t.mock.timers.enable({ apis: ["Date"], now: opens });
  await sweep(opens, true);
  assert.equal((await store.referrals(r.leadId)).length, 1);
});

test("no firm covers it, or the only one is shut AND paused: the staff queue at once, no waiting", async () => {
  assert.equal((await route("MS")).queue, "no_eligible_firm");
  const f = await newFirm("AL", { alone: true });
  setSchedule(f.id, shutToday());
  await pauseFirm(f.id, { by: "ffc", reason: "billing", note: "", resumeOn: "" }, "t");
  assert.equal((await route("AL")).queue, "no_eligible_firm");
});

test("holds do not chain: the limit counts from the first time the lead was held", async (t) => {
  const f = await newFirm("TN", { alone: true });
  setSchedule(f.id, shutToday());
  const r = await route("TN");
  assert.equal(r.queue, WAITING);
  // The firm is still shut when the time comes, and would open the next day, but the lead has waited its limit.
  const opens = Date.parse(r.retryAt!), day = (ms: number) => localTime(ms, "America/New_York").date;
  r.heldSince = new Date(opens - 4 * 86_400_000).toISOString();
  setSchedule(f.id, { ...DEFAULT_SCHEDULE, vacations: [{ from: day(Date.now()), to: day(opens + 3_600_000) }] });
  t.mock.timers.enable({ apis: ["Date"], now: opens });
  await sweep(opens, true);
  assert.equal(r.queue, "no_eligible_firm");
  assert.equal(r.retryAt, undefined);
});

test("a held lead gets a warm call with a script; done is audited and changes nothing else", async (t) => {
  const f = await newFirm("LA", { alone: true });
  setSchedule(f.id, { ...shutToday(), tz: "America/New_York" });
  const r = await route("LA");
  assert.equal(r.queue, WAITING);
  const item = (await warmCalls()).find((x) => x.leadId === r.leadId)!;
  assert.match(item.script, /^We've received your request\. FaultFreeClaims is not a law firm\. We'll pass it to an independent attorney's office that handles car accident cases in Louisiana\. They open on \w+day and should contact you after that\. If you don't hear from them, call us at 866-331-6985\.$/);
  assert.doesNotMatch(item.script, new RegExp(f.firm));
  assert.match(warmScript({ ...(await store.get(r.leadId))!, language: "es" }, r.retryAt!, "America/Chicago"), /no es un bufete de abogados.+accidentes de auto en Luisiana\. Abren el .+ a las .+ 866-331-6985\.$/); // 11 PM Central
  assert.match(warmScript((await store.get(r.leadId))!, "2026-12-14T13:00:00.000Z", "America/New_York"), /They open at 8:00 AM EST on Monday and should/);

  const done = (token: string) => warmDone(new Request("http://x/", { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {} }), { params: Promise.resolve({ id: r.leadId }) });
  assert.equal((await done("")).status, 401);
  assert.equal((await done("prc_x")).status, 401);
  const before = r.retryAt;
  assert.equal((await done("dev-agent-token")).status, 200);
  assert.equal((await done("dev-token")).status, 404);
  assert.ok((await warmCalls()).find((x) => x.leadId === r.leadId)!.calledAt); // called, still listed as waiting
  assert.deepEqual([r.queue, r.retryAt], [WAITING, before]);
  assert.equal((await store.audit(r.leadId)).filter((e) => e.action === "lead.warm_call_done").length, 1);
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(before!) });
  await sweep(Date.parse(before!), true);
  assert.deepEqual((await store.referrals(r.leadId)).map((x) => x.attorneyId), [f.id]); // still assigned at opening
});

test("a note or Contacted keeps the hold, and the lead is still assigned at opening", async (t) => {
  const f = await newFirm("SC", { alone: true });
  setSchedule(f.id, shutToday());
  const r = await route("SC");
  await store.addNote(r.leadId, "dev", "called them");
  await store.setStatus(r.leadId, "contacted", "dev");
  await sweep(Date.now(), true);
  assert.equal(r.queue, WAITING);
  const opens = Date.parse(r.retryAt!);
  t.mock.timers.enable({ apis: ["Date"], now: opens });
  await sweep(opens, true);
  assert.deepEqual((await store.referrals(r.leadId)).map((x) => x.attorneyId), [f.id]);
  assert.equal((await store.get(r.leadId))!.status, "sent_to_attorney");
  assert.equal(r.heldSince, undefined);
});

test("closing, moving back to New or Cancel auto-assign ends the hold", async () => {
  const f = await newFirm("MS", { alone: true });
  setSchedule(f.id, shutToday());
  for (const to of ["closed_lost", "new"] as const) {
    const r = await route("MS");
    await store.setStatus(r.leadId, to, "dev");
    await sweep(Date.now(), true);
    assert.equal(r.queue, "staff_got_there_first", to);
  }
  const r = await route("MS");
  const cancel = (body: unknown, token = "dev-agent-token") => cancelRoute(new Request("http://x/", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: r.leadId }) });
  assert.equal((await cancel({ reason: "handle_myself" }, "prc_x")).status, 401);
  assert.equal((await cancel({ reason: "call 555" })).status, 422);
  assert.equal((await cancel({ reason: "handle_myself" })).status, 200);
  assert.equal((await cancel({ reason: "handle_myself" })).status, 404);
  assert.deepEqual([r.queue, r.retryAt], ["auto_assign_cancelled", undefined]);
  assert.equal((await store.audit(r.leadId)).filter((e) => e.action === "lead.auto_assign_cancelled").length, 1);
});

const tap = (id: string, outcome: string, token = "dev-agent-token", takeBack?: boolean) => outcomeRoute(new Request("http://x/", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ outcome, takeBack }) }), { params: Promise.resolve({ id }) });
const actions = async (id: string) => (await store.audit(id)).map((e) => e.action);

test("one tap on a held lead: lawyer or stop ends the hold, closes it and is audited", async () => {
  const f = await newFirm("TN", { alone: true });
  setSchedule(f.id, shutToday());
  for (const [outcome, reason] of [["has_lawyer", "client_has_lawyer"], ["asked_to_stop", "do_not_contact"]]) {
    const r = await route("TN");
    assert.equal(r.queue, WAITING);
    assert.equal((await tap(r.leadId, outcome, "prc_x")).status, 401);
    assert.equal((await tap(r.leadId, "something")).status, 422);
    assert.equal((await tap(r.leadId, outcome)).status, 200);
    const lead = (await store.get(r.leadId))!;
    assert.equal(lead.status, "closed_lost", outcome);
    assert.equal(outcome === "has_lawyer" ? lead.represented === "yes" : await store.isDoNotContact(lead.phone), true);
    assert.deepEqual([r.queue, r.retryAt], ["auto_assign_cancelled", undefined]);
    const log = await store.audit(r.leadId);
    assert.equal(log.find((e) => e.action === "lead.move_reason")!.detail.reason, reason);
    for (const a of ["lead.auto_assign_cancelled", "lead.outcome_recorded"]) assert.ok((await actions(r.leadId)).includes(a as never), a);
  }
});

test("one tap on a lead a firm has: taken back for that reason; a signed case stays", async () => {
  const f = await newFirm("GA", { alone: true });
  const lawyer = await route("GA"), r = await route("GA");
  // First answer names the firm and asks. A lawyer claim writes nothing yet; a stop is already on do-not-contact.
  for (const [id, outcome] of [[lawyer.leadId, "has_lawyer"], [r.leadId, "asked_to_stop"]]) {
    const res = await tap(id, outcome);
    assert.deepEqual([res.status, await res.json()], [409, { ok: false, error: "firm_has_it", firms: [f.firm], notified: outcome === "asked_to_stop" }]);
    assert.equal((await store.referrals(id))[0].outcome, "pending");
    assert.equal((await store.get(id))!.status, "sent_to_attorney");
  }
  assert.notEqual((await store.get(lawyer.leadId))!.represented, "yes");
  const kept = await outcomeRoute(new Request("http://x/", { method: "POST", headers: { authorization: "Bearer dev-agent-token" }, body: JSON.stringify({ outcome: "has_lawyer", keep: true }) }), { params: Promise.resolve({ id: lawyer.leadId }) });
  assert.equal(kept.status, 200);
  assert.match((await store.notes(lawyer.leadId)).at(-1)!.body, /^Said they have a lawyer\. Left with /);
  assert.equal((await store.audit(lawyer.leadId)).find((e) => e.action === "lead.outcome_recorded")!.detail.left, "with_firm");
  assert.equal((await store.referrals(lawyer.leadId))[0].outcome, "pending");
  assert.equal(await store.isDoNotContact((await store.get(r.leadId))!.phone), true);
  const notices = (id: string) => store.referrals(id).then(([x]) => thread(x.id).filter((m) => m.from === "system" && m.body === STOP_NOTICE).length);
  assert.equal(await notices(r.leadId), 1); // told as soon as the stop is recorded
  assert.equal(await notices(lawyer.leadId), 0);
  assert.ok((await actions(r.leadId)).includes("firm.notified_stop" as never));
  const logged = async () => (await actions(r.leadId)).filter((a) => a === "lead.outcome_recorded").length;
  assert.equal(await logged(), 1); // even if staff leave it with the firm
  assert.equal((await tap(r.leadId, "asked_to_stop", undefined, true)).status, 200);
  assert.equal(await logged(), 1);
  const [ref] = await store.referrals(r.leadId);
  assert.equal(ref.outcome, "withdrawn");
  assert.equal((await store.audit(r.leadId)).find((e) => e.action === "practice.revoked")!.detail.reason, "do_not_contact");

  const signed = await route("GA");
  await store.setStatus(signed.leadId, "signed", "dev");
  assert.equal((await tap(signed.leadId, "has_lawyer")).status, 409);
  assert.equal((await tap(signed.leadId, "asked_to_stop")).status, 200);
  assert.equal((await store.get(signed.leadId))!.status, "signed");
  assert.notEqual((await store.referrals(signed.leadId))[0].outcome, "withdrawn");
  assert.deepEqual(thread((await store.referrals(signed.leadId))[0].id).filter((m) => m.from === "system").map((m) => m.body), [STOP_NOTICE]);
});

test("closing or sending a held lead ends the hold at once, not at the next sweep", async () => {
  const f = await newFirm("SC", { alone: true });
  setSchedule(f.id, shutToday());
  const r = await route("SC");
  const patch = (status: string) => patchLead(new Request("http://x/", { method: "PATCH", headers: { authorization: "Bearer dev-agent-token", "content-type": "application/json" }, body: JSON.stringify({ status, reason: "other" }) }), { params: Promise.resolve({ id: r.leadId }) });
  assert.equal((await patch("contacted")).status, 200);
  assert.equal(r.queue, WAITING);
  assert.equal((await patch("closed_lost")).status, 200);
  assert.equal(r.queue, "staff_got_there_first");
  assert.ok(!(await warmCalls()).some((x) => x.leadId === r.leadId));
});

test("sending by hand to a closed or capped firm warns first, then is recorded", async () => {
  const f = await newFirm("GA");
  setSchedule(f.id, shutToday());
  const l = await newLead("GA");
  await store.setStatus(l.id, "qualified", "dev");
  const send = (extra: object) => referRoute(new Request("http://x/", { method: "POST", headers: { authorization: "Bearer dev-token", "content-type": "application/json" }, body: JSON.stringify({ attorneyId: f.id, ...extra }) }), { params: Promise.resolve({ id: l.id }) } as never);
  for (const extra of [{}, { confirm: "true" }]) {
    const res = await send(extra);
    assert.equal(res.status, 409);
    assert.deepEqual((await res.json()).warnings, ["On vacation"]);
  }
  assert.equal((await store.referrals(l.id)).length, 0);
  assert.equal((await send({ confirm: true })).status, 201);
  const e = (await store.audit(l.id)).find((x) => x.action === "referral.override")!;
  assert.deepEqual([e.actor, e.detail.attorneyId, e.detail.why], ["dev", f.id, "vacation"]);
});

test("the full-marks signed rate is a setting", () => {
  process.env.FFC_ROUTING_SIGNED_FULL_MARKS = "0.5";
  assert.equal(signedFullMarks(), 0.5);
  process.env.FFC_ROUTING_SIGNED_FULL_MARKS = "7";
  assert.equal(signedFullMarks(), 0.3);
  delete process.env.FFC_ROUTING_SIGNED_FULL_MARKS;
});
