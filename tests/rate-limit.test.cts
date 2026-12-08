/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");

test("intake is rate limited per client IP (in-memory store), and a different IP is unaffected", async () => {
  delete process.env.FFC_LEADS_DATABASE_URL;
  process.env.FFC_LEADS_INTAKE_SECRET = "test-secret-" + "x".repeat(20);
  const route = require("../src/app/api/v1/leads/route");
  const body = JSON.stringify({ name: "FAKE", phone: "5550100000", consent: true, consentVersion: "2026-12-v1", lang: "en" });
  const send = (ip: string) => route.POST(new Request("http://x/api/v1/leads", {
    method: "POST", body, headers: { "x-ffc-intake-secret": process.env.FFC_LEADS_INTAKE_SECRET!, "x-forwarded-for": ip },
  }));
  const codes: number[] = [];
  for (let i = 0; i < 12; i++) codes.push((await send("198.51.100.1")).status);
  assert.deepEqual(codes.slice(0, 10), Array(10).fill(201));
  assert.deepEqual(codes.slice(10), [429, 429]);
  assert.equal((await send("198.51.100.2")).status, 201);
});

test("listing leads writes a lead.listed audit event without lead data", async () => {
  const { store } = require("../src/lib/store");
  const route = require("../src/app/api/v1/leads/route");
  const res = await route.GET(new Request("http://x/api/v1/leads?status=new", { headers: { authorization: "Bearer dev-token" } }));
  assert.equal(res.status, 200);
  const all = (store as { _audit: { action: string; leadId: unknown; detail: Record<string, string> }[] })._audit;
  const ev = all.filter((e) => e.action === "lead.listed").at(-1);
  assert.ok(ev && ev.leadId === null && ev.detail.filters === "status" && /^\d+$/.test(ev.detail.count));
});

test("without a forwarded client IP the per-IP bucket is skipped (global bucket still applies)", async () => {
  const route = require("../src/app/api/v1/leads/route");
  const body = JSON.stringify({ name: "FAKE", phone: "5550100000", consent: true, consentVersion: "2026-12-v1", lang: "en" });
  const send = () => route.POST(new Request("http://x/api/v1/leads", { method: "POST", body, headers: { "x-ffc-intake-secret": process.env.FFC_LEADS_INTAKE_SECRET! } }));
  const codes: number[] = [];
  for (let i = 0; i < 15; i++) codes.push((await send()).status);
  assert.deepEqual(codes, Array(15).fill(201));
});

test("sign-in is limited per email (hashed), independent of IP; other emails unaffected", async () => {
  const { signInGuard } = require("../src/lib/signin-guard");
  const attempt = (email: string, ip: string) => signInGuard(new Request("http://x/api/auth/sign-in/email", { method: "POST", body: JSON.stringify({ email }), headers: { "x-forwarded-for": ip } }));
  for (let i = 0; i < 10; i++) assert.equal(await attempt("Victim@Example.test", `203.0.113.${i}`), null); // rotating IPs does not help
  const res = await attempt("victim@example.test", "203.0.113.200");
  assert.equal(res.status, 429);
  assert.equal(await attempt("other@example.test", "203.0.113.1"), null);
  assert.equal(await signInGuard(new Request("http://x/api/auth/get-session")), null); // only sign-in is counted
});

test("a retried submission with the same Idempotency-Key returns the saved lead (200), not a second row", async () => {
  const route = require("../src/app/api/v1/leads/route");
  const { store } = require("../src/lib/store");
  const body = JSON.stringify({ name: "FAKE Idem", phone: "5550100001", consent: true, consentVersion: "2026-12-v1", lang: "en" });
  const send = (key: string | null, ip: string) => route.POST(new Request("http://x/api/v1/leads", { method: "POST", body, headers: { "x-ffc-intake-secret": process.env.FFC_LEADS_INTAKE_SECRET!, "x-ffc-client-ip": ip, ...(key ? { "idempotency-key": key } : {}) } }));
  const before = (await store.list({})).length;
  const a = await send("submission-key-0001", "198.51.100.50");
  const b = await send("submission-key-0001", "198.51.100.50"); // the retry
  assert.equal(a.status, 201); assert.equal(b.status, 200);
  const [ja, jb] = [await a.json(), await b.json()];
  assert.equal(jb.id, ja.id); assert.equal(jb.duplicate, true);
  assert.equal((await store.list({})).length, before + 1);
  assert.equal((await send("submission-key-0002", "198.51.100.51")).status, 201); // a different submission is a new lead
  assert.equal((await send("bad key!", "198.51.100.52")).status, 201); // invalid key is ignored, not an error
});
