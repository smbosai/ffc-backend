// Speed to lead: times from submit, the two targets, why a request missed 90 seconds, and what firms report.
import { test } from "node:test";
import assert from "node:assert/strict";
delete process.env.FFC_LEADS_DATABASE_URL;
import { speedReport, times, type SpeedCase } from "../src/lib/reports/speed";
import { GET } from "../src/app/api/v1/reports/speed/route";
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
  assert.deepEqual([ok.status, (await ok.json()).days], [200, 7]);
});
