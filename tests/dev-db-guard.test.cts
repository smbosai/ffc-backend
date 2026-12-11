// No developer script takes a database from a .env file by itself, and none accepts a production host.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";

// A workspace like the real one: <top>/.env, and the app three folders down. "next" only reports what it was given.
const top = mkdtempSync(join(tmpdir(), "ffc-dev-"));
after(() => rmSync(top, { recursive: true, force: true }));
const app = join(top, "memory", "coder", "worktree");
const put = (file: string, text: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
const prod = "postgresql://o:PRODSECRET@ep-prod-pooler.neon.tech/neondb?sslmode=require&x=1";
const back = "postgresql://o:PRODSECRET@ep-back.neon.tech/neondb";
const qa = "postgresql://o:QASECRET@ep-qa.neon.tech/ffc_qa";
put(join(top, ".env"), `FFC_LEADS_DATABASE_URL="${prod}"\nFFC_BACKEND_DATABASE_URL_UNPOOLED="${back}"\nOTHER_STORE_URL="postgres://u:p@h/x"\nFFC_LEADS_AUTH_SECRET=from-dotenv\nMAILGUN_API_KEY=MAILSECRET\nFFC_FIRM_ALERT_FROM=a@x.test\nFFC_OPS_ALERT_EMAIL=b@x.test\n`);
put(join(app, "node_modules/next/dist/bin/next"), `console.log(JSON.stringify({ argv: process.argv.slice(2), env: process.env }));\n`);
mkdirSync(join(app, "scripts"), { recursive: true });
for (const f of ["dev.mjs", "db-guard.mjs", "rehearse-deploy.mjs"]) copyFileSync(join(__dirname, "..", "scripts", f), join(app, "scripts", f));

function dev(env: Record<string, string> = {}, ...args: string[]) {
  const run = spawnSync(process.execPath, [join(app, "scripts/dev.mjs"), ...args], { encoding: "utf8", env: { PATH: process.env.PATH, ...env } });
  const given = run.stdout ? (JSON.parse(run.stdout) as { argv: string[]; env: Record<string, string> }) : undefined;
  return { status: run.status, said: run.stderr, given };
}

test("with nothing asked for it runs on sample data, even if the shell or a .env file names production", () => {
  put(join(app, ".env.local"), `FFC_LEADS_DATABASE_URL="${prod}"\n`);
  for (const env of [{}, { FFC_LEADS_DATABASE_URL: prod, FFC_BACKEND_DATABASE_URL: back }, { FFC_SAMPLE_DATA: "1", FFC_DEV_DATABASE_URL: qa }, { FFC_SAMPLE_DATA: "1", FFC_LEADS_DATABASE_URL: prod, FFC_BACKEND_DATABASE_URL: back }]) {
    const { status, said, given } = dev(env);
    assert.equal(status, 0, said);
    assert.match(said, /Sample mode/);
    assert.equal(given!.env.FFC_LEADS_DATABASE_URL, ""); // blank, so Next cannot fill it from .env.local
    assert.doesNotMatch(JSON.stringify(given!.env), /PRODSECRET|QASECRET/);
    assert.equal(given!.env.FFC_LEADS_AUTH_SECRET, undefined);
  }
  rmSync(join(app, ".env.local"));
});

test("FFC_DEV_DATABASE_URL or --db=qa gives that database and no other database setting", () => {
  const direct = dev({ FFC_DEV_DATABASE_URL: qa }, "-p", "3999");
  assert.equal(direct.status, 0, direct.said);
  assert.equal(direct.given!.env.FFC_LEADS_DATABASE_URL, qa);
  assert.equal(direct.given!.env.FFC_LEADS_AUTH_SECRET, "from-dotenv");
  assert.deepEqual(direct.given!.argv.slice(-2), ["-p", "3999"]);
  assert.doesNotMatch(JSON.stringify(direct.given!.env), /PRODSECRET|OTHER_STORE_URL":"p/);
  assert.doesNotMatch(direct.said, /QASECRET|neon\.tech/);

  const none = dev({}, "--db=qa");
  assert.equal(none.status, 1);
  assert.match(none.said, /FFC_LEADS_QA_DATABASE_URL is not set/);
  const named = dev({ FFC_LEADS_QA_DATABASE_URL: qa }, "--db=qa");
  assert.equal(named.given!.env.FFC_LEADS_DATABASE_URL, qa);
  assert.ok(!named.given!.argv.includes("--db=qa"));
});

test("email is off in every mode, whether the settings come from a .env file or the shell", () => {
  put(join(app, ".env.local"), "MAILGUN_API_KEY=MAILSECRET\nFFC_ACCOUNT_EMAIL_FROM=c@x.test\n");
  const shell = { MAILGUN_API_KEY: "MAILSECRET", FFC_OPS_ALERT_FROM: "d@x.test", FFC_OPS_ALERT_EMAIL: "e@x.test" };
  for (const run of [dev(shell), dev({ ...shell, FFC_SAMPLE_DATA: "1" }), dev({ ...shell, FFC_DEV_DATABASE_URL: qa }), dev({ ...shell, FFC_LEADS_QA_DATABASE_URL: qa }, "--db=qa")]) {
    assert.equal(run.status, 0, run.said);
    assert.match(run.said, /[Ee]mail (is )?(OFF|off)/);
    assert.equal(run.given!.env.MAILGUN_API_KEY, ""); // blank, so Next cannot fill it from .env.local
    assert.doesNotMatch(JSON.stringify(run.given!.env), /MAILSECRET|@x\.test/);
  }
  rmSync(join(app, ".env.local"));
});

test("a production host is refused, pooled or direct, and nothing is printed or started", () => {
  const bad = [prod, "postgresql://a:PRODSECRET@EP-PROD.neon.tech./other_qa", "postgres://a:PRODSECRET@ep-back-pooler.neon.tech/ffc_qa", "postgres://a:PRODSECRET@ep-qa.neon.tech/ffc_qa?host=ep-prod.neon.tech", "postgres://a:PRODSECRET@ep-qa.neon.tech/ffc_qa?options=endpoint%3Dep-prod", "postgres://a:PRODSECRET@ep-prod.neon.tech%2E/ffc_qa", "postgres://a:PRODSECRET@ep%2Dprod.neon.tech/ffc_qa", "https://ep-qa.neon.tech/x", "nonsense"];
  for (const url of bad) for (const { status, said, given } of [dev({ FFC_DEV_DATABASE_URL: url }), dev({ FFC_LEADS_QA_DATABASE_URL: url }, "--db=qa")]) {
    assert.equal(status, 1, said);
    assert.equal(given, undefined);
    assert.doesNotMatch(said, /PRODSECRET|neon\.tech/i);
  }
  assert.equal(dev({ FFC_DEV_DATABASE_URL: qa }, "--db=qa").status, 1);
  // Another --db value is not quietly read as "qa".
  const other = dev({ FFC_LEADS_QA_DATABASE_URL: qa }, "--db=production");
  assert.equal(other.status, 1);
  assert.match(other.said, /only --db option/);
});

test("each of the four production names is refused on its own", () => {
  for (const name of ["FFC_LEADS_DATABASE_URL", "FFC_LEADS_DATABASE_URL_UNPOOLED", "FFC_BACKEND_DATABASE_URL", "FFC_BACKEND_DATABASE_URL_UNPOOLED"]) {
    const { status, said } = dev({ [name]: "postgres://a:b@ep-only.neon.tech/neondb", FFC_DEV_DATABASE_URL: "postgres://a:b@ep-only.neon.tech/ffc_qa" });
    assert.equal(status, 1, name);
    assert.ok(said.includes(`same host as ${name},`), said);
  }
});

test("the rehearsal refuses a production host that only a .env file above it names", () => {
  for (const host of ["ep-prod.neon.tech", "ep-back.neon.tech"]) {
    const run = spawnSync(process.execPath, [join(app, "scripts/rehearse-deploy.mjs")], { encoding: "utf8", env: { PATH: process.env.PATH, FFC_LEADS_QA_DATABASE_URL: `postgres://a:PRODSECRET@${host}/ffc_qa` } });
    assert.equal(run.status, 1);
    assert.match(run.stdout, /refused, it is on the same host as FFC_/);
    assert.doesNotMatch(run.stdout + run.stderr, /PRODSECRET|neon\.tech/);
  }
});

test("Next itself leaves a blank variable blank, whatever a .env file in the app folder says", () => {
  put(join(app, ".env.local"), `FFC_LEADS_DATABASE_URL="${prod}"\n`);
  const code = `require(${JSON.stringify(require.resolve("@next/env", { paths: [dirname(require.resolve("next/package.json"))] }))}).loadEnvConfig(${JSON.stringify(app)}, true, { info() {}, error() {} }); process.stdout.write(JSON.stringify(process.env.FFC_LEADS_DATABASE_URL));`;
  assert.equal(spawnSync(process.execPath, ["-e", code], { encoding: "utf8", env: { PATH: process.env.PATH, FFC_LEADS_DATABASE_URL: "" } }).stdout, '""');
  rmSync(join(app, ".env.local"));
});
