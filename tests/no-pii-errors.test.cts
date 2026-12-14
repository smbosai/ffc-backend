// A database failure must never put a claimant's name, phone, email or description in a log. Fake people only; PGlite.
// Each guard has its own test, so taking any one of them out fails one of these.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { sql } from "drizzle-orm";
import { pgTable, text } from "drizzle-orm/pg-core";

Object.assign(process.env, { FFC_LEADS_DATABASE_URL: "postgres://not-dialled", FFC_IP_HASH_SALT: "test-salt-not-a-secret", FFC_LEADS_AUTH_SECRET: "test-only-secret-test-only-secret-1234", FFC_LEADS_AUTH_URL: "http://localhost:3000", FFC_LEADS_INTAKE_SECRET: "test-intake-secret" });
/* eslint-disable @typescript-eslint/no-require-imports -- loaded after the environment is set */
const { testDb } = require("./pg-helper") as typeof import("./pg-helper");
const { useTestDb, db, withTxDb } = require("../src/db") as typeof import("../src/db");
const { DbError, safeLog, scrub } = require("../src/lib/safe-error") as typeof import("../src/lib/safe-error");
const { guarded } = require("../src/lib/safe-after") as typeof import("../src/lib/safe-after");
const { onRequestError } = require("../src/instrumentation") as typeof import("../src/instrumentation");
const route = require("../src/app/api/v1/leads/route") as typeof import("../src/app/api/v1/leads/route");

const NAME = "Zed Fakename", PHONE = "5550142222", EMAIL = "zed.fakename@example.test", STORY = "FAKE crash story about a red truck";
const FAKES = [NAME, PHONE, EMAIL, STORY, "Fakename"];
const probe = pgTable("pii_probe", { phone: text("phone").unique("pii_probe_phone_key"), note: text("note") });

let env: Awaited<ReturnType<typeof testDb>>;
before(async () => {
  env = await testDb();
  useTestDb(env.pg ? env.db : null);
  await env.pg.exec("create table pii_probe (phone text constraint pii_probe_phone_key unique, note text)");
});
after(() => useTestDb(null));

/** Everything written to the console while `run` runs, and what it threw. */
async function watch(run: () => Promise<unknown>) {
  const out: string[] = [], keep = { ...console };
  for (const k of ["log", "error", "warn", "info", "debug"] as const) console[k] = (...a: unknown[]) => { out.push(a.map((x) => (typeof x === "string" ? x : require("node:util").inspect(x, { depth: 8, showHidden: true }))).join(" ")); };
  let result: unknown, thrown: unknown;
  try { result = await run(); } catch (e) { thrown = e; } finally { Object.assign(console, keep); }
  return { text: out.join("\n"), result, thrown };
}
const clean = (text: string) => {
  for (const f of FAKES) assert.ok(!text.includes(f), `the log holds "${f}": ${text.slice(0, 300)}`);
  for (const bad of ["params", "Key (", "Failed query", "Failing row", "pii_probe ("]) assert.ok(!text.includes(bad), `the log holds "${bad}"`);
};
const twice = () => db().insert(probe).values({ phone: PHONE, note: STORY });

test("without the guard the failure DOES leak (so the tests below mean something)", async () => {
  await env.db.insert(probe).values({ phone: PHONE, note: STORY });
  const { thrown } = await watch(() => env.db.insert(probe).values({ phone: PHONE, note: STORY }).then((r) => r));
  const { text } = await watch(async () => console.error(thrown));
  assert.ok(text.includes(PHONE) && text.includes("params"), text.slice(0, 200));
  await env.db.execute(sql`delete from pii_probe`);
});

test("db(): a unique violation arrives as a DbError with the code and constraint only; printing it shows no personal data", async () => {
  await twice();
  const { thrown } = await watch(() => twice().then((r) => r));
  assert.ok(thrown instanceof DbError, String(thrown));
  assert.equal((thrown as InstanceType<typeof DbError>).code, "23505");
  assert.equal((thrown as InstanceType<typeof DbError>).constraint, "pii_probe_phone_key");
  assert.equal((thrown as { cause?: unknown }).cause, undefined);
  assert.equal((thrown as Error).message, "database error 23505");
  const { text } = await watch(async () => console.error(thrown));
  clean(text);
  // The same through catch(), finally() and await, and a query that never reaches the table.
  for (const run of [async () => { try { await twice(); } catch (e) { throw e; } }, () => twice().catch((e: unknown) => { throw e; }), () => twice().finally(() => undefined)]) {
    const r = await watch(run);
    assert.ok(r.thrown instanceof DbError);
    clean((await watch(async () => console.error(r.thrown))).text);
  }
  const missing = await watch(() => db().execute(sql`select ${PHONE} from no_such_table_${sql.raw("x")}`).then((r) => r));
  assert.ok(missing.thrown instanceof DbError);
  assert.equal((missing.thrown as InstanceType<typeof DbError>).code, "42P01");
  clean((await watch(async () => console.error(missing.thrown))).text);
});

test("a multi-line field cannot smuggle itself into the stack through a fake \"    at\" line", async () => {
  const sneaky = `line one\n    at Jane Doe 555-010-1234 (/x.js:1:1)\n    at ${STORY}`;
  await env.db.insert(probe).values({ phone: "5550100001", note: sneaky });
  const { thrown } = await watch(() => db().insert(probe).values({ phone: "5550100001", note: sneaky }).then((r) => r));
  assert.ok(thrown instanceof DbError);
  const stack = String((thrown as Error).stack);
  for (const bad of ["Jane Doe", "555-010-1234", STORY, "5550100001", "params"]) assert.ok(!stack.includes(bad), `the stack holds "${bad}"`);
  const { text } = await watch(async () => console.error(thrown));
  for (const bad of ["Jane Doe", "555-010-1234", "5550100001"]) assert.ok(!text.includes(bad));
  const raw = (await watch(() => env.db.insert(probe).values({ phone: "5550100001", note: sneaky }).then((r) => r))).thrown;
  assert.ok(!String((scrub(raw) as Error).stack).includes("Jane Doe"));
  // The other two ways out: safeLog and onRequestError, given the raw error.
  const logged = await watch(async () => { safeLog("sneaky", raw); await onRequestError(raw, { path: "/", method: "POST", headers: {} }, { routePath: "/api/v1/leads", routeType: "route" }); });
  for (const bad of ["Jane Doe", "555-010-1234", "5550100001", "params", "    at "]) assert.ok(!logged.text.includes(bad), `the log holds "${bad}"`);
  await env.db.execute(sql`delete from pii_probe where phone = '5550100001'`);
});

test("withTxDb(): a failure inside a transaction is a DbError too, and our own errors pass through unchanged", async () => {
  const { thrown } = await watch(() => withTxDb(async (d) => { await d.transaction(async (tx) => { await tx.insert(probe).values({ phone: PHONE, note: STORY }); }); }));
  assert.ok(thrown instanceof DbError, String(thrown));
  assert.equal((thrown as InstanceType<typeof DbError>).code, "23505");
  clean((await watch(async () => console.error(thrown))).text);
  const mine = new Error("our own message");
  const again = await watch(() => withTxDb(async (d) => { await d.transaction(async () => { throw mine; }); }));
  assert.equal(again.thrown, mine);
});

test("safeLog(): a raw drizzle error is logged as label, name, code and constraint only", async () => {
  const raw = (await watch(() => env.db.insert(probe).values({ phone: PHONE, note: STORY }).then((r) => r))).thrown;
  const { text } = await watch(async () => safeLog("probe_failed", raw));
  clean(text);
  const line = JSON.parse(text);
  assert.deepEqual(line, { event: "probe_failed", name: "DbError", code: "23505", constraint: "pii_probe_phone_key", table: "pii_probe" });
  // A plain error: its message is never copied.
  const plain = await watch(async () => safeLog("other", new TypeError(`bad value ${NAME}`)));
  clean(plain.text);
  assert.equal(JSON.parse(plain.text).name, "TypeError");
  assert.ok(scrub(raw) instanceof DbError);
});

test("after(): a callback that throws a database error is logged clean and does not escape", async () => {
  const { thrown, text } = await watch(() => guarded("probe_after_failed", () => env.db.insert(probe).values({ phone: PHONE, note: STORY }).then((r) => r))());
  assert.equal(thrown, undefined);
  clean(text);
  assert.equal(JSON.parse(text).event, "probe_after_failed");
});

test("onRequestError: an unhandled error from a route, action or page is logged clean", async () => {
  const raw = (await watch(() => env.db.insert(probe).values({ phone: PHONE, note: STORY }).then((r) => r))).thrown;
  const { text } = await watch(async () => onRequestError(raw, { path: `/x?name=${NAME}`, method: "POST", headers: {} }, { routePath: "/api/v1/leads", routeType: "route" }));
  clean(text);
  assert.deepEqual(JSON.parse(text), { event: "request_error", name: "DbError", code: "23505", constraint: "pii_probe_phone_key", table: "pii_probe", route: "/api/v1/leads", type: "route" });
});

// A trigger that fails the way a constraint does: with the whole row in .detail.
const fail = (when: "insert" | "update", on: boolean) => env.pg.exec(on
  ? `create or replace function zz_fail() returns trigger language plpgsql as $$ begin raise exception 'blocked' using detail = 'Failing row contains ' || to_jsonb(new)::text; end $$;
     create trigger zz_${when} before ${when} on leads for each row execute function zz_fail();`
  : `drop trigger if exists zz_${when} on leads`);
const post = (body: unknown, key: string) => route.POST(new Request("http://localhost/api/v1/leads", { method: "POST", headers: { "content-type": "application/json", "x-ffc-intake-secret": "test-intake-secret", "idempotency-key": key, "x-forwarded-for": "203.0.113.9" }, body: JSON.stringify(body) }));
const lead = { name: NAME, phone: PHONE, email: EMAIL, description: STORY, consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", source: { url: "/", state: "FL", lang: "en" } };

test("the intake route, step 1: a database failure is a bare 500, logged clean, not rethrown", async () => {
  await fail("insert", true);
  try {
    const { result, thrown, text } = await watch(() => post(lead, "step-one-key-0001"));
    assert.equal(thrown, undefined, "the route rethrew");
    const res = result as Response;
    assert.equal(res.status, 500);
    const body = await res.text();
    assert.deepEqual(JSON.parse(body), { ok: false, error: "server_error" });
    for (const f of FAKES) assert.ok(!body.includes(f));
    clean(text);
    assert.equal(JSON.parse(text.trim().split("\n")[0]).event, "lead_intake_failed");
  } finally { await fail("insert", false); }
});

test("the intake route, step 2: a database failure is a bare 500, logged clean, not rethrown", async () => {
  const ok = await post(lead, "step-two-key-0002");
  assert.equal(ok.status, 201);
  await fail("update", true);
  try {
    const { result, thrown, text } = await watch(() => post({ step: 2, injured: "yes", accidentType: "Truck Accidents", description: STORY }, "step-two-key-0002"));
    assert.equal(thrown, undefined, "the route rethrew");
    const res = result as Response;
    assert.equal(res.status, 500);
    const body = await res.text();
    assert.deepEqual(JSON.parse(body), { ok: false, error: "server_error" });
    clean(text);
  } finally { await fail("update", false); }
});

test("the intake route: database failures from our website still count toward the intake-errors alert, and the alert holds nothing personal", async () => {
  const { recentAlerts } = require("../src/lib/ops/health") as typeof import("../src/lib/ops/health");
  assert.ok(!(await recentAlerts()).some((a) => a.condition === "intake_errors"), "an alert before the failures");
  await fail("insert", true);
  try {
    // The limit is 5 in 10 minutes: five here make the test stand alone (earlier tests add two more, which is fine).
    const { text } = await watch(async () => { for (let i = 0; i < 5; i++) assert.equal((await post(lead, `alert-key-000${i}`)).status, 500); });
    clean(text);
  } finally { await fail("insert", false); }
  const alert = (await recentAlerts()).find((a) => a.condition === "intake_errors");
  assert.ok(alert, "removing noteIntakeError() from the route catch must fail this test");
  clean(JSON.stringify(alert));
});

// The guards above only hold if nothing goes round them.
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const f = join(dir, n); return statSync(f).isDirectory() ? files(f) : /\.(ts|tsx)$/.test(n) ? [f] : []; });
const src = join(__dirname, "..", "src");
test("nothing in src imports after() from next/server except src/lib/safe-after.ts", () => {
  const bad = files(src).filter((f) => !f.endsWith(join("lib", "safe-after.ts")) && /import\s*\{[^}]*\bafter\b[^}]*\}\s*from\s*"next\/server"/.test(readFileSync(f, "utf8")));
  assert.deepEqual(bad, []);
});
test("a database handle is made in src/db/index.ts only, and always through guardDb", () => {
  const made = files(src).filter((f) => /\bdrizzle(Pool)?\(/.test(readFileSync(f, "utf8")));
  assert.deepEqual(made.map((f) => f.slice(src.length + 1)), [join("db", "index.ts")]);
  const index = readFileSync(join(src, "db", "index.ts"), "utf8");
  assert.equal((index.match(/guardDb\(/g) ?? []).length, 3); // makeDb, useTestDb, withTxDb
  assert.match(index, /guardDb\(drizzle\(neon/);
  assert.match(index, /guardDb\(drizzlePool\(/);
});
test("nothing in src logs an error object whole or its cause", () => {
  const bad = files(src).filter((f) => /console\.(error|warn|log)\([^)]*\b(e|err|error)\b\s*[,)]/.test(readFileSync(f, "utf8").replace(/\b(e|err|error) instanceof Error \? \1\.name/g, "")));
  assert.deepEqual(bad.map((f) => f.slice(src.length + 1)), []);
});
