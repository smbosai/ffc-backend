// Health checks: each condition, once an hour, no personal details, and the open and guarded routes.
import { test } from "node:test";
import assert from "node:assert/strict";
delete process.env.FFC_LEADS_DATABASE_URL;
import { GET as health } from "../src/app/api/v1/health/route";
import { GET as cron } from "../src/app/api/v1/cron/ops/route";
import { GET as ops, PUT as saveOps } from "../src/app/api/v1/ops/route";
import { POST as ping } from "../src/app/api/v1/intake/fallback-ping/route";
import { POST as leadsPost } from "../src/app/api/v1/leads/route";
import { outbox } from "../src/lib/alerts/notifier";
import { businessMinutes, DEFAULT_OPS, isOpen, problems, raise, recentAlerts, runChecks } from "../src/lib/ops/health";
import { beat } from "../src/lib/ops/state";
import { store } from "../src/lib/store";

process.env.FFC_LEADS_INTAKE_SECRET = "fake-intake-secret";
process.env.CRON_SECRET = "fake-cron";
const NOON_THU = Date.parse("2026-12-10T17:00:00Z"); // Thursday 12:00 in New York
const staff = (token: string, method = "GET", body?: unknown) => new Request("http://x/", { method, headers: { authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
const site = (secret: string, body: unknown) => new Request("http://x/", { method: "POST", headers: { "x-ffc-intake-secret": secret, "content-type": "application/json" }, body: JSON.stringify(body) });
const conditions = async (now: number) => (await problems(now)).map((p) => p.condition);

const routingFor = (leadId: string, retryAt: string) => {
  const s = (globalThis as unknown as { __ffcRouting: { records: Map<string, unknown> } }).__ffcRouting;
  s.records.set(leadId, { leadId, queue: retryAt ? "waiting_for_open" : "", retryAt: retryAt || undefined });
};

test("business time: weekdays in New York, within opening hours", () => {
  assert.equal(isOpen(NOON_THU, DEFAULT_OPS), true);
  assert.equal(isOpen(Date.parse("2026-12-12T17:00:00Z"), DEFAULT_OPS), false); // Saturday
  assert.equal(isOpen(Date.parse("2026-12-10T13:00:00Z"), DEFAULT_OPS), false); // 08:00
  assert.equal(businessMinutes(Date.parse("2026-12-09T22:00:00Z"), Date.parse("2026-12-10T15:00:00Z"), DEFAULT_OPS), 120); // 17:00 to 10:00 next day
});

test("a stalled sweeper, a quiet website, an untouched lead and a spam flood are each found", async () => {
  for (const l of await store.list({})) await store.setStatus(l.id, "closed" as never, "t");
  assert.deepEqual((await conditions(NOON_THU)).filter((c) => c !== "no_website_leads"), []);
  await beat("sweep", NOON_THU - 4 * 60_000);
  assert.ok((await conditions(NOON_THU)).includes("sweeper_stalled"));
  await beat("sweep", NOON_THU);
  assert.ok(!(await conditions(NOON_THU)).includes("sweeper_stalled"));

  const make = async (k: number, minutesAgo: number, over: Record<string, unknown> = {}) => {
    const r = await leadsPost(site("fake-intake-secret", { name: `FAKE Health ${k}`, phone: `55503002${String(k).padStart(2, "0")}`, consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", source: { url: "", state: "FL", city: "", practice: "", lang: "en" } }));
    const lead = (await store.get((await r.json()).id))!;
    Object.assign(lead, { createdAt: new Date(NOON_THU - minutesAgo * 60_000).toISOString(), status: "new" }, over);
    return lead;
  };
  for (const l of await store.list({})) l.createdAt = new Date(NOON_THU - 30 * 86_400_000).toISOString();
  const first = await make(1, 26 * 60);
  Object.assign(first, { status: "contacted" });
  assert.deepEqual(await conditions(NOON_THU), []); // the quiet alarm is off until someone turns it on
  assert.equal((await saveOps(staff("dev-token", "PUT", { ...DEFAULT_OPS, quietOn: true }))).status, 200);
  assert.deepEqual(await conditions(NOON_THU), ["no_website_leads"]); // yesterday 10:00: more than 6 business hours
  const fresh = await make(2, 10);
  assert.deepEqual(await conditions(NOON_THU), []);
  fresh.createdAt = new Date(NOON_THU - 20 * 60_000).toISOString();
  const waiting = (await problems(NOON_THU)).find((p) => p.condition === "lead_unassigned")!;
  assert.ok(waiting.text.includes(fresh.id));
  assert.doesNotMatch(waiting.text, /FAKE|5550300|Car/);
  // Held until firms open, or already written on by staff: not waiting.
  routingFor(fresh.id, new Date(NOON_THU + 3_600_000).toISOString());
  assert.deepEqual(await conditions(NOON_THU), []);
  routingFor(fresh.id, "");
  await store.addNote(fresh.id, "staff-1", "FAKE note");
  assert.ok(!(await conditions(NOON_THU)).includes("lead_unassigned"));
  for (let k = 3; k < 8; k++) await make(k, 5, { spamSuspect: "honeypot" });
  assert.ok((await conditions(NOON_THU)).includes("spam_rate"));
});

test("one alert per condition per hour, to the staff outbox, with nothing personal", async () => {
  const before = outbox().length;
  const first = await runChecks(NOON_THU);
  assert.ok(first.sent >= 1, JSON.stringify(first));
  assert.equal((await runChecks(NOON_THU)).sent, 0);
  const sent = outbox().slice(before);
  assert.ok(sent.every((m) => m.audience === "staff" && m.channel === "email"));
  assert.doesNotMatch(JSON.stringify([sent, await recentAlerts()]), /FAKE Health|55503002/);
  assert.equal(await raise({ condition: "t_once", text: "x" }), true);
  assert.equal(await raise({ condition: "t_once", text: "x" }), false);
});

test("repeated failed website requests and the website's fallback ping raise alerts", async () => {
  const before = outbox().length;
  for (let i = 0; i < 30; i++) assert.equal((await leadsPost(site("wrong-secret", {}))).status, 401); // a flood of fakes
  assert.equal(outbox().length, before);
  assert.ok(!(await recentAlerts()).some((a) => a.condition === "intake_errors"));
  assert.equal((await (await ops(staff("dev-token"))).json()).rejected, 30);
  for (let i = 0; i < 5; i++) assert.equal((await leadsPost(site("fake-intake-secret", { name: "x" }))).status, 422); // ours, refused
  assert.ok((await recentAlerts()).some((a) => a.condition === "intake_errors"));
  assert.equal((await ping(site("wrong", { reason: "config" }))).status, 401);
  assert.equal((await ping(site("fake-intake-secret", { reason: "rejected", name: "FAKE Person" }))).status, 200);
  const alert = (await recentAlerts()).find((a) => a.condition === "email_fallback")!;
  assert.match(alert.text, /the app refused it/);
  assert.doesNotMatch(alert.text, /FAKE/);
});

test("health is open and holds no data; cron and ops are guarded", async () => {
  assert.equal((await cron(new Request("http://x/"))).status, 401);
  assert.equal((await cron(new Request("http://x/", { headers: { authorization: "Bearer fake-cron" } }))).status, 200);
  await beat("sweep"); // the real clock now
  const res = await health(), body = await res.json();
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(body).sort(), ["build", "checks", "db", "ok", "sweeper"]);
  assert.equal((await ops(staff("dev-agent-token"))).status, 403);
  assert.equal((await saveOps(staff("dev-agent-token", "PUT", DEFAULT_OPS))).status, 403);
  assert.equal((await saveOps(staff("dev-token", "PUT", { ...DEFAULT_OPS, close: "08:00" }))).status, 422);
  assert.equal((await saveOps(staff("dev-token", "PUT", { ...DEFAULT_OPS, quietHours: 8 }))).status, 200);
  assert.equal((await (await ops(staff("dev-token"))).json()).settings.quietHours, 8);
});

test("on a daily-cron plan a missing heartbeat is a warning, never a 503", async () => {
  process.env.FFC_CRON_DAILY_ONLY = "1";
  await beat("sweep", Date.now() - 86_400_000);
  await new Promise((r) => setTimeout(r, 10_100)); // past the health cache
  const res = await health(), body = await res.json();
  assert.deepEqual([res.status, body.sweeper, body.warning], [200, "stalled", "cron: daily-only plan"]);
  assert.ok(!(await conditions(Date.now())).includes("sweeper_stalled"));
  delete process.env.FFC_CRON_DAILY_ONLY;
});

test("a TEST lead raises nothing and does not count as website traffic", async () => {
  process.env.FFC_SMOKE_TOKEN = "fake-smoke-token-0123456789-0123456789";
  for (const l of await store.list({})) Object.assign(l, { status: "contacted", createdAt: new Date(NOON_THU - 30 * 86_400_000).toISOString() });
  const body = { name: "Smoke Test", phone: "5550100000", consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", source: { state: "FL", lang: "en" }, smoke: process.env.FFC_SMOKE_TOKEN };
  assert.equal((await saveOps(staff("dev-token", "PUT", { ...DEFAULT_OPS, quietOn: true }))).status, 200);
  const before = (await conditions(NOON_THU)).sort();
  for (let k = 0; k < 6; k++) {
    const req = site("fake-intake-secret", body);
    req.headers.set("x-ffc-smoke", process.env.FFC_SMOKE_TOKEN);
    const lead = (await store.get((await (await leadsPost(req)).json()).id))!;
    // Even reopened, old enough to be "waiting" and marked as spam, it stays out of every counter.
    Object.assign(lead, { status: "new", spamSuspect: "honeypot", createdAt: new Date(NOON_THU - 30 * 60_000).toISOString() });
  }
  assert.deepEqual((await conditions(NOON_THU)).sort(), before);
  assert.ok(!before.includes("lead_unassigned") && !before.includes("spam_rate"));
  // Quiet alarm: a real request yesterday, only tests since. The tests do not silence it.
  const real = (await store.list({}))[0];
  Object.assign(real, { createdAt: new Date(NOON_THU - 26 * 3_600_000).toISOString(), source: { ...real.source, channel: "website" } });
  assert.ok((await conditions(NOON_THU)).includes("no_website_leads"));
  delete process.env.FFC_SMOKE_TOKEN;
});

test("/ops says email is on only with the mail key, a sender and a recipient", async () => {
  const on = async () => (await (await ops(staff("dev-token"))).json()).emailOn;
  const all = { MAILGUN_API_KEY: "test-not-a-key", FFC_OPS_ALERT_FROM: "ops@example.com", FFC_OPS_ALERT_EMAIL: "team@example.com" };
  try {
    Object.assign(process.env, all);
    assert.equal(await on(), true);
    for (const name of Object.keys(all) as (keyof typeof all)[]) {
      delete process.env[name];
      assert.equal(await on(), false, name);
      process.env[name] = all[name];
    }
  } finally { for (const name of Object.keys(all)) delete process.env[name]; }
});
