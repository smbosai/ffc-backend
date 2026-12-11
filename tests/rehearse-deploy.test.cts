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
  const run = spawnSync(process.execPath, [script], { encoding: "utf8", env: { PATH: process.env.PATH, FFC_LEADS_QA_DATABASE_URL: "postgresql://o:SECRETPASSWORD@ep-x.neon.tech/neondb" } });
  assert.equal(run.status, 1);
  assert.doesNotMatch(run.stdout + run.stderr, /SECRETPASSWORD|neon\.tech/);
});

test("the rehearsal passes on an empty database, apart from migrations still to be generated", () => {
  const run = spawnSync(process.execPath, [script, "--pretend-merged"], { encoding: "utf8", timeout: 400_000 });
  const fails = run.stdout.split("\n").filter((l) => /^(FAIL|SKIP)/.test(l) && !/^FAIL {2}§3 (the migrations hold|the hand-written guards)/.test(l));
  assert.deepEqual(fails, [], run.stdout);
  assert.match(run.stdout, /PASS {2}§8 smoke test lead/);
});
