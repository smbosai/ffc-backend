// The deploy rehearsal: it must refuse anything not marked QA, and keep working end to end on the in-memory database.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";

const script = join(__dirname, "..", "scripts", "rehearse-deploy.mjs");

test("only a direct URL whose database name says QA is accepted", async () => {
  const { refusal } = (await import(script)) as { refusal: (url: string, env?: Record<string, string>) => string };
  assert.equal(refusal("postgresql://o:p@ep-x.neon.tech/ffc_qa?sslmode=require"), "");
  for (const url of ["postgresql://o:p@ep-x.neon.tech/neondb", "postgresql://o:p@qa.example.com/ffc", "postgresql://o:p@ep-x.neon.tech/aqaba", "postgresql://o:p@ep-x-pooler.neon.tech/ffc_qa", "https://x/ffc_qa", "nonsense"]) assert.ok(refusal(url), url);
  const same = "postgresql://o:p@ep-x.neon.tech/ffc_qa";
  assert.ok(refusal(same, { FFC_LEADS_DATABASE_URL: same }));
  // Another database on the app's own Neon branch, reached pooled or direct, in either setting.
  for (const app of ["postgresql://a:b@ep-x-pooler.neon.tech/neondb", "postgresql://a:b@EP-X.neon.tech/neondb"])
    for (const name of ["FFC_LEADS_DATABASE_URL", "FFC_LEADS_DATABASE_URL_UNPOOLED"]) assert.match(refusal(same, { [name]: app }), /same host/);
  assert.equal(refusal(same, { FFC_LEADS_DATABASE_URL: "postgresql://a:b@ep-y-pooler.neon.tech/neondb" }), "");
  const run = spawnSync(process.execPath, [script], { encoding: "utf8", env: { PATH: process.env.PATH, FFC_LEADS_QA_DATABASE_URL: "postgresql://o:SECRETPASSWORD@ep-x.neon.tech/neondb" } });
  assert.equal(run.status, 1);
  assert.doesNotMatch(run.stdout + run.stderr, /SECRETPASSWORD|neon\.tech/);
});

test("the rehearsal passes on an empty database, with the real migrations", () => {
  const run = spawnSync(process.execPath, [script], { encoding: "utf8", timeout: 400_000, env: { PATH: process.env.PATH } });
  assert.deepEqual(run.stdout.split("\n").filter((l) => /^(FAIL|SKIP)/.test(l)), [], run.stdout);
  assert.match(run.stdout, /PASS {2}§8 smoke test lead/);
});
