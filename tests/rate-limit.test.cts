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
