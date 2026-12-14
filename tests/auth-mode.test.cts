/* eslint-disable @typescript-eslint/no-require-imports */
// Proves: the dev token and the dev login stub work only while the in-memory store is active.
// Run: npm test
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { requireStaff } = require("../src/lib/session");
const login = require("../src/app/api/v1/auth/login/route");

const withEnv = async (env: Record<string, string | undefined>, fn: () => Promise<void>) => {
  const saved = { ...process.env };
  for (const k of ["FFC_LEADS_DATABASE_URL", "FFC_LEADS_AUTH_SECRET"]) delete process.env[k];
  Object.assign(process.env, env);
  try { await fn(); } finally { process.env = saved; }
};
const devReq = () => new Request("http://x/api/v1/leads", { headers: { authorization: "Bearer dev-token" } });
const loginReq = () => new Request("http://x/api/v1/auth/login", { method: "POST", body: JSON.stringify({ password: "dev-password" }) });
const URL_ = "postgres://u:p@localhost/none";

test("memory store, non-production: dev token and login stub work", () => withEnv({ NODE_ENV: "development" }, async () => {
  assert.deepEqual(await requireStaff(devReq()), { kind: "staff", id: "dev", role: "admin" });
  assert.equal((await login.POST(loginReq())).status, 200);
}));

test("database URL set, auth secret MISSING: dev token rejected, stub off", () => withEnv({ NODE_ENV: "development", FFC_LEADS_DATABASE_URL: URL_ }, async () => {
  assert.equal(await requireStaff(devReq()), null);
  assert.equal((await login.POST(loginReq())).status, 503); // fails closed
}));

test("database URL set, auth secret set: dev token still rejected, stub off", () => withEnv({ NODE_ENV: "development", FFC_LEADS_DATABASE_URL: URL_, FFC_LEADS_AUTH_SECRET: "x".repeat(40) }, async () => {
  assert.equal(await requireStaff(devReq()), null);
  assert.equal((await login.POST(loginReq())).status, 404);
}));

test("production without database: dev token rejected, stub off, API returns 503 (no in-memory fallback)", () => withEnv({ NODE_ENV: "production" }, async () => {
  assert.equal(await requireStaff(devReq()), null);
  assert.equal((await login.POST(loginReq())).status, 503);
  const leads = require("../src/app/api/v1/leads/route");
  assert.equal((await leads.POST(new Request("http://x/api/v1/leads", { method: "POST", body: "{}" }))).status, 503);
  assert.equal((await leads.GET(devReq())).status, 503);
}));

test("Vercel: dev login stub refused even if NODE_ENV says development (404 with a database, 503 without)", () => withEnv({ NODE_ENV: "development", VERCEL: "1" }, async () => {
  assert.equal((await login.POST(loginReq())).status, 404);
  const { devStubAllowed, sampleModeActive } = require("../src/lib/mode");
  assert.equal(devStubAllowed(), false);
  assert.equal(sampleModeActive(), false);
}));

test("production on Vercel with a database: login stub refused", () => withEnv({ NODE_ENV: "production", VERCEL: "1", FFC_LEADS_DATABASE_URL: URL_, FFC_LEADS_AUTH_SECRET: "x".repeat(40), FFC_LEADS_AUTH_URL: "https://leads.example" }, async () => {
  assert.equal((await login.POST(loginReq())).status, 404);
  assert.equal(require("../src/lib/mode").sampleModeActive(), false);
}));

test("sample mode is true only on a local non-production run with no database", async () => {
  const { sampleModeActive } = require("../src/lib/mode");
  await withEnv({ NODE_ENV: "development" }, async () => assert.equal(sampleModeActive(), true));
  await withEnv({ NODE_ENV: "production" }, async () => assert.equal(sampleModeActive(), false));
  await withEnv({ NODE_ENV: "development", FFC_LEADS_DATABASE_URL: URL_ }, async () => assert.equal(sampleModeActive(), false));
  await withEnv({ NODE_ENV: "development", VERCEL: "1" }, async () => assert.equal(sampleModeActive(), false));
});
