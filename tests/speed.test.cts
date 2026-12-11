// Speed to lead: times from submit, the two targets, why a request missed 90 seconds, and what firms report.
import { test } from "node:test";
import assert from "node:assert/strict";
delete process.env.FFC_LEADS_DATABASE_URL;
import { speedReport, times, type SpeedCase } from "../src/lib/reports/speed";
import { reportCases } from "../src/lib/reports/read";
import { GET } from "../src/app/api/v1/reports/speed/route";
import { intake } from "../src/lib/intake";
import { pauseFirm } from "../src/lib/routing/router";
import { store } from "../src/lib/store";
import { acceptTerms } from "./terms-helper";
import type { AuditEvent, Lead } from "../src/lib/types";

const NOW = new Date("2026-12-10T18:00:00Z");
const T0 = Date.parse("2026-12-10T15:00:00Z");
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
let n = 0;
const lead = (over: Partial<Lead> = {}): Lead => ({
  id: `l${++n}`, createdAt: at(0), state: "FL", name: "FAKE Secret Name", phone: "5550100777", email: "secret@example.com", spamSuspect: "",
  source: { practice: "car-accidents", channel: "website", utm: { gclid: "x" } }, ...over,
}) as Lead;
const ev = (action: string, s: number, detail: Record<string, string> = {}) => ({ id: `e${++n}`, at: at(s), action, actor: "t", leadId: "", detail }) as AuditEvent;
const ref = (id: string, sent: number, ack: number | null = null, revoked: number | null = null, firm = "FAKE Firm A") =>
  ({ id, firm, sentAt: at(sent), acknowledgedAt: ack === null ? null : at(ack), revokedAt: revoked === null ? null : at(revoked) }) as SpeedCase["referrals"][number];

const fast: SpeedCase = { lead: lead(), referrals: [ref("r1", 20, 320)], audit: [ev("lead.status_changed", 10, { to: "qualified" }), ev("practice.outcome", 3920, { referralId: "r1", update: "not_signed", reason: "no_case" })] };
// Firm A let it expire; firm B took it and signed.
const moved: SpeedCase = { lead: lead({ state: "GA" }), referrals: [ref("r2", 50, null, 950), ref("r3", 960, 1000, null, "FAKE Firm B")], audit: [ev("practice.outcome", 5000, { referralId: "r3", update: "signed" })] };
const held = (why: string, over: Partial<Lead> = {}, reasons = ""): SpeedCase => ({ lead: lead(over), referrals: [], audit: [ev("lead.rules_checked", 1, { outcome: why === "needs_review" ? "needs_review" : "qualified", reasons }), ev("lead.queued", 2, { why })] });
const cases = [
  fast, moved, held("waiting_for_open"), held("no_eligible_firm"), held("needs_review"), held("needs_review", { spamSuspect: "honeypot" as never }, "possible_spam"),
  { lead: lead(), referrals: [], audit: [ev("lead.rules_checked", 1, { outcome: "not_qualified", reasons: "has_lawyer" })] },
  { lead: lead({ duplicateOf: "l1" }), referrals: [], audit: [] },
  { lead: lead({ createdAt: new Date(NOW.getTime() - 30_000).toISOString() }), referrals: [], audit: [] }, // 30 s old: still in time
  { lead: lead({ createdAt: "2026-09-01T00:00:00Z" }), referrals: [], audit: [] }, // before the period
] as SpeedCase[];

test("percentiles are nearest-rank and empty is empty", () => {
  assert.deepEqual(times([10, 40, 20, 30]), { n: 4, median: 20, p90: 40 });
  assert.equal(times([]), null);
});

test("targets, stages and exclusions", () => {
  const r = speedReport(cases, 30, NOW);
  assert.deepEqual(r.excluded, { duplicates: 1, turnedAway: 1 });
  assert.equal(r.total.leads, 7);
  assert.deepEqual(r.total.within90, { hit: 2, of: 6 }); // the 30-second-old one is not judged yet
  assert.deepEqual(r.total.within15, { hit: 1, of: 2 }); // counted from the first firm it was sent to
  assert.deepEqual(r.total.toAssign, { n: 2, median: 20, p90: 50 });
  assert.deepEqual(r.stages[1].step, { n: 1, median: 10, p90: 10 });
  assert.deepEqual(r.stages[2].sinceSubmit, { n: 2, median: 320, p90: 1000 });
});

test("by firm, each referral stands alone", () => {
  const [a, b] = speedReport(cases, 30, NOW).groups.Firm;
  assert.deepEqual([a.key, a.leads, a.within90, a.within15], ["FAKE Firm A", 2, { hit: 2, of: 2 }, { hit: 1, of: 2 }]);
  assert.deepEqual([b.key, b.leads, b.within90, b.within15], ["FAKE Firm B", 1, { hit: 0, of: 0 }, { hit: 1, of: 1 }]);
});

test("why each miss happened, newest first, with no personal details anywhere", () => {
  const r = speedReport(cases, 30, NOW);
  assert.deepEqual(r.missed.map((m) => m.reason).sort(), ["closed", "needs_review", "no_firm", "spam_hold"]);
  assert.doesNotMatch(JSON.stringify(r), /Secret Name|5550100777|secret@/);
  assert.deepEqual(Object.keys(r.groups), ["Day", "Week", "State", "Practice", "Source", "Firm"]);
  assert.equal(r.groups.Day[0].key, "2026-12-10");
  assert.equal(r.groups.Week[0].key, "Week of 2026-12-07");
});

test("a quick decline is an answer; a firm we paused is not blamed", () => {
  const declined = { lead: lead(), audit: [], referrals: [{ ...ref("r4", 20, null, 120, "FAKE Firm C"), outcome: "declined" }] } as SpeedCase;
  const paused = { lead: lead(), audit: [], referrals: [{ ...ref("r5", 20, null, 2000, "FAKE Firm D"), outcome: "expired", excused: true }] } as SpeedCase;
  const r = speedReport([declined, paused], 30, NOW);
  assert.deepEqual(r.total.within15, { hit: 1, of: 1 });
  assert.deepEqual(r.groups.Firm.map((f) => [f.key, f.within15]), [["FAKE Firm C", { hit: 1, of: 1 }], ["FAKE Firm D", { hit: 0, of: 0 }]]);
  assert.deepEqual(r.total.toAck, { n: 1, median: 120, p90: 120 }); // time to answer = time to decline
});

test("requests that came in with auto-assign off are counted apart, never as misses", () => {
  const hand = { lead: lead(), audit: [ev("lead.manual_mode", 0)], referrals: [ref("r6", 600, 700)] } as SpeedCase;
  const waiting = { lead: lead(), audit: [ev("lead.manual_mode", 0)], referrals: [] } as SpeedCase;
  const r = speedReport([fast, hand, waiting], 30, NOW);
  assert.deepEqual([r.total.within90, r.total.toAssign?.n, r.missed.length], [{ hit: 1, of: 1 }, 1, 0]);
  assert.deepEqual([r.manual.leads, r.manual.toAssign, r.manual.within15], [2, { n: 1, median: 600, p90: 600 }, { hit: 1, of: 1 }]);
});

test("intake remembers that auto-assign was off, and a pause says who paused", async () => {
  const made = await intake({ name: "FAKE Hand", phone: "5550100888", consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", source: { url: "https://faultfreeclaims.com/get-started", state: "FL", city: "", practice: "", lang: "en" } }, "website", { ip: "", userAgent: "" } as never);
  assert.ok(made.ok);
  assert.ok((await store.audit(made.lead.id)).some((e) => e.action === "lead.manual_mode"));

  const firm = acceptTerms(await store.createAttorney({ firm: "FAKE Paused", contactName: "x", phone: "", email: "", states: ["FL"], cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "" }, "t"));
  await store.setStatus(made.lead.id, "qualified", "t");
  const sent = await store.refer(made.lead.id, firm.id, "t", { fields: null, method: "portal", note: "" });
  assert.ok(typeof sent === "object", String(sent));
  await pauseFirm(firm.id, { by: "ffc", reason: "other" as never, note: "", resumeOn: "" }, "t");
  const row = speedReport(await reportCases(), 30).groups.Firm.find((f) => f.key === "FAKE Paused")!;
  assert.deepEqual([row.takenBack, row.within15], [{ ffc: 1, firm: 0 }, { hit: 0, of: 0 }]);
});

test("what firms report, by state and source", () => {
  const f = speedReport(cases, 30, NOW).feedback;
  assert.deepEqual(f.State.map((x) => [x.key, x.signed, x.notSigned, x.reasons]), [["FL", 0, 1, [{ label: "No viable case", n: 1 }]], ["GA", 1, 0, []]]);
  assert.deepEqual(f.Source.map((x) => x.key), ["Paid search"]);
});

test("admins only", async () => {
  const get = (token: string) => GET(new Request("http://x/?days=7", { headers: token ? { authorization: `Bearer ${token}` } : {} }));
  assert.equal((await get("")).status, 401);
  assert.equal((await get("dev-agent-token")).status, 403);
  const ok = await get("dev-token");
  const body = await ok.json();
  assert.deepEqual([ok.status, body.days, body.autoAssign], [200, 7, false]); // tests are not a dev server
});
