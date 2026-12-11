// Ad spend against cases: attribution, costs per step, missing spend never $0, admin only, audited.
import { test } from "node:test";
import assert from "node:assert/strict";
delete process.env.FFC_LEADS_DATABASE_URL;
import { adChannel, costReport, saveSpend, type Spend } from "../src/lib/reports/spend";
import type { CaseRow } from "../src/lib/reports/sources";
import { DELETE, POST } from "../src/app/api/v1/reports/spend/route";
import { GET as sources } from "../src/app/api/v1/reports/sources/route";
import { store } from "../src/lib/store";

const lead = (id: string, utm: Record<string, string>, over: Record<string, unknown> = {}) =>
  ({ id, duplicateOf: "", spamSuspect: "", status: "new", qualifiedAt: "", createdAt: "2026-11-10T15:00:00Z", source: { channel: "website", utm }, ...over }) as never;
const ref = (over: Record<string, unknown>) => ({ acknowledged: false, revoked: false, billedCents: 0, outcome: "", ...over }) as never;
const req = (token: string, method: string, body?: unknown, url = "http://x/") => new Request(url, { method, headers: { authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });

test("which budget a lead counts against", () => {
  const of = (utm: Record<string, string>, channel = "website") => adChannel(lead("a", utm, { source: { channel, utm } }));
  assert.equal(of({ gclid: "yes" }), "google_ads");
  assert.equal(of({ utm_source: "facebook", utm_medium: "paid_social" }), "meta");
  assert.equal(of({ fbclid: "yes" }), null); // an unpaid share
  assert.equal(of({ utm_source: "lsa" }), "lsa");
  assert.equal(of({ utm_source: "bing", utm_medium: "cpc" }), "other");
  assert.equal(of({ referrer_domain: "google.com" }), null);
  assert.equal(of({ gclid: "yes" }, "phone_agent"), null);
});

test("costs per step by month and channel; missing spend stays missing", () => {
  const rows: CaseRow[] = [
    { lead: lead("a", { gclid: "yes" }), referrals: [ref({ acknowledged: true, outcome: "signed", billedCents: 150000 })] },
    { lead: lead("b", { gclid: "yes" }, { status: "qualified" }), referrals: [] },
    { lead: lead("c", { gclid: "yes" }), referrals: [] },
    { lead: lead("a2", { utm_source: "bing", utm_medium: "cpc" }, { duplicateOf: "a" }), referrals: [] }, // same person: first touch only
    { lead: lead("s", { gclid: "yes" }, { spamSuspect: "honeypot" }), referrals: [] },
    { lead: lead("m", { utm_source: "ig", utm_medium: "paid" }), referrals: [] },
    { lead: lead("late", { gclid: "yes" }, { createdAt: "2026-12-01T03:00:00Z" }), referrals: [] }, // still November in New York
  ];
  const spend: Spend[] = [
    { id: "1", month: "2026-11", channel: "google_ads", campaign: "", cents: 100000 },
    { id: "2", month: "2026-11", channel: "google_ads", campaign: "brand", cents: 20000 },
    { id: "3", month: "2026-10", channel: "lsa", campaign: "", cents: 5000 },
  ];
  const [google, meta, lsa] = costReport(rows, spend);
  assert.deepEqual([google.month, google.channel, google.leads, google.qualified, google.acknowledged, google.signed, google.spendCents], ["2026-11", "google_ads", 4, 2, 1, 1, 120000]);
  assert.deepEqual([google.perLeadCents, google.perQualifiedCents, google.perAcknowledgedCents, google.perSignedCents, google.netCents], [30000, 60000, 120000, 120000, 30000]);
  assert.deepEqual([meta.channel, meta.spendCents, meta.perLeadCents, meta.netCents], ["meta", null, null, null]);
  assert.deepEqual([lsa.month, lsa.leads, lsa.spendCents, lsa.perLeadCents, lsa.netCents], ["2026-10", 0, 5000, null, -5000]);
});

test("entering spend: admin only, validated, replaced not doubled, audited", async () => {
  const ok = { month: "2026-11", channel: "meta", campaign: "FL cars", amount: "250.50" };
  for (const bad of [{ ...ok, amount: "0" }, { ...ok, amount: "-5" }, { ...ok, amount: "1,000" }, { ...ok, month: "2026-13" }, { ...ok, channel: "tv" }]) assert.equal(await saveSpend(bad, "t"), null, JSON.stringify(bad));
  assert.equal((await POST(req("dev-agent-token", "POST", ok))).status, 403);
  assert.equal((await DELETE(req("dev-agent-token", "DELETE", undefined, "http://x/?id=1"))).status, 403);
  assert.equal((await POST(req("dev-token", "POST", ok))).status, 200);
  const again = await (await POST(req("dev-token", "POST", { ...ok, campaign: "fl cars", amount: "300" }))).json();
  const admin = await (await sources(req("dev-token", "GET"))).json();
  assert.deepEqual(admin.spend.filter((s: Spend) => s.channel === "meta").map((s: Spend) => s.cents), [30000]);
  const agent = await (await sources(req("dev-agent-token", "GET"))).json();
  assert.ok(!("costs" in agent) && !("spend" in agent));
  assert.equal((await DELETE(req("dev-token", "DELETE", undefined, `http://x/?id=${again.entry.id}`))).status, 200);
  const trail = (await store.audit(null as never)).filter((e) => e.action.startsWith("spend."));
  assert.deepEqual(trail.map((e) => [e.action, e.detail.amount, e.detail.was ?? ""]), [["spend.saved", "250.50", ""], ["spend.saved", "300.00", "250.50"], ["spend.removed", "300.00", ""]]);
});
