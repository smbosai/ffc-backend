import { checkSecondFactor, devTotpKey, isEnrolled } from "../src/lib/practice/two-factor";
import { totpFor } from "./practice-helper";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { assertNoAuthFlagSafe } from "../src/lib/mode";
import { requireStaff, isIntake } from "../src/lib/session";
import { store } from "../src/lib/store"; // in-memory: no database URL is set when this loads
import { GET as listLeads, POST as createLead } from "../src/app/api/v1/leads/route";

const FLAG = "FFC_DEV_NO_AUTH";
const env = process.env as Record<string, string | undefined>;
const set = (v: Record<string, string | undefined>) => {
  for (const [k, val] of Object.entries({ [FLAG]: "1", NODE_ENV: "development", VERCEL: undefined, FFC_LEADS_DATABASE_URL: undefined, FFC_LEADS_AUTH_SECRET: undefined, FFC_LEADS_AUTH_URL: undefined, ...v }))
    if (val === undefined) delete env[k]; else env[k] = val;
};
const req = () => new Request("http://localhost:3220/api/v1/leads");
const refused = async (v: Record<string, string | undefined>) => {
  set(v);
  assert.equal((await listLeads(req())).status, 401, JSON.stringify(v));
  assert.equal(await requireStaff(req()), null);
};
const database = { FFC_LEADS_DATABASE_URL: "postgres://x:y@127.0.0.1:1/z", FFC_LEADS_AUTH_SECRET: "test-secret-test-secret-test-secret", FFC_LEADS_AUTH_URL: "http://localhost:3220" };

test("(a) production + flag: 401 (with a database, as production runs)", () => refused({ NODE_ENV: "production", ...database }));
test("(a2) production + flag without a database: never an admin", async () => { set({ NODE_ENV: "production" }); assert.equal(await requireStaff(req()), null); assert.notEqual((await listLeads(req())).status, 200); });
test("(b) VERCEL=1 + development + flag: 401", () => refused({ VERCEL: "1" }));
test("(c) database URL + development + flag: 401", () => refused(database));
test("(d) NODE_ENV test or unset + flag: 401", async () => { await refused({ NODE_ENV: "test" }); await refused({ NODE_ENV: undefined }); });
test("without the flag: 401", async () => { await refused({ [FLAG]: undefined }); await refused({ [FLAG]: "0" }); });

test("(e) development + sample data + flag: admin, and every request is audited", async () => {
  set({});
  const before = (await store.audit(null)).length;
  assert.deepEqual(await requireStaff(req()), { kind: "staff", id: "dev-no-auth", role: "admin" });
  assert.equal((await listLeads(req())).status, 200);
  const rows = (await store.audit(null)).slice(before).filter((e) => e.action === "auth.dev_bypass" && e.actor === "dev-no-auth");
  assert.equal(rows.length, 2);
});

test("build and server start refuse the flag in production or on Vercel", () => {
  set({ NODE_ENV: "production" }); assert.throws(assertNoAuthFlagSafe);
  set({ VERCEL: "1" }); assert.throws(assertNoAuthFlagSafe);
  set({}); assert.doesNotThrow(assertNoAuthFlagSafe);
});

test("intake still needs its secret with login off", async () => {
  set({}); env.FFC_LEADS_INTAKE_SECRET = "s3cret-test";
  assert.equal(isIntake(req()), false);
  const post = (secret: string) => createLead(new Request("http://localhost:3220/api/v1/leads", { method: "POST", headers: { "content-type": "application/json", "x-ffc-intake-secret": secret }, body: "{}" }));
  assert.equal((await post("wrong")).status, 401);
  assert.equal((await post("s3cret-test")).status, 422); // authorised, then rejected for the empty body
});

test("(f) only mode.ts and this test name the variable", () => {
  const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
  const root = join(__dirname, "..");
  const files = [...["src", "scripts", "tests"].flatMap((d) => walk(join(root, d))), join(root, "next.config.ts")];
  const hits = files.filter((f) => readFileSync(f, "utf8").includes(FLAG)).map((f) => f.slice(root.length + 1)).sort();
  assert.deepEqual(hits, ["src/lib/mode.ts", "tests/dev-no-auth.test.cts"]);
});

test("the fixed dev key exists only on a local development server with the switch on, never in production", async () => {
  const off = (v: Record<string, string | undefined>) => {
    set(v);
    assert.equal(devTotpKey(), "", JSON.stringify(v));
    assert.equal(isEnrolled("sample-member-owner1"), false);
  };
  const quiet = console.error; console.error = () => {};
  off({ [FLAG]: undefined });
  off({ NODE_ENV: "production" });
  off({ NODE_ENV: "test" });
  off({ VERCEL: "1" });
  off(database);
  console.error = quiet;
  set({});
  assert.equal(isEnrolled("sample-member-owner2"), true);
  assert.equal(isEnrolled("a-real-member"), false); // only the fake sample accounts
  assert.equal(await checkSecondFactor("sample-member-owner2", { code: await totpFor(devTotpKey()) }), "ok");
});
