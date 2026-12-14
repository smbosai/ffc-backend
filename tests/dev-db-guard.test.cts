// No developer script takes a database from a .env file by itself, and none accepts a production host.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

// The staging Neon project: its app database (neondb) and the QA database (ffc_qa) share one host.
const stgApp = "postgresql://o:STGSECRET@ep-stg-pooler.neon.tech/neondb?sslmode=require";
const stgDirect = "postgresql://o:STGSECRET@ep-stg.neon.tech/neondb";
const stgQa = "postgresql://o:QASECRET@ep-stg.neon.tech/ffc_qa";
const withStaging = (names: Record<string, string>) => {
  const file = join(top, ".env");
  const before = readFileSync(file, "utf8");
  writeFileSync(file, before + Object.entries(names).map(([k, v]) => `${k}="${v}"\n`).join(""));
  return () => writeFileSync(file, before);
};
const staging = { FFC_STAGING_DATABASE_URL: stgDirect, FFC_STAGING_DATABASE_URL_UNPOOLED: stgDirect, FFC_STAGING_APP_DATABASE_URL: stgApp };

test("the staging app database is refused, pooled or direct, however the name is written; ffc_qa beside it is accepted", () => {
  const undo = withStaging(staging);
  try {
    const bad = [stgApp, stgDirect, stgDirect + "/", "postgresql://o:STGSECRET@ep-stg.neon.tech/NeonDB", "postgresql://o:STGSECRET@ep-stg.neon.tech/neon%64b", "postgresql://o:STGSECRET@ep-stg.neon.tech/%6Eeondb/", "postgresql://o:STGSECRET@EP-STG.neon.tech./neondb",
      "postgresql://o:STGSECRET@ep-stg.neon.tech", "postgresql://o:STGSECRET@ep-stg.neon.tech/", "postgresql://o:STGSECRET@ep-stg.neon.tech/%zz", "postgresql://o:STGSECRET@ep-stg.neon.tech/neon%2564b", "postgresql://o:STGSECRET@ep-stg.neon.tech/neon%252564b", "postgresql://neondb:STGSECRET@ep-stg.neon.tech/", "postgresql://o:STGSECRET@ep-stg.neon.tech/ffc_qa?dbname=neondb"];
    for (const url of bad) for (const { status, said, given } of [dev({ FFC_DEV_DATABASE_URL: url }), dev({ FFC_LEADS_QA_DATABASE_URL: url }, "--db=qa")]) {
      assert.equal(status, 1, url.replace(/:[^@]*@/, ":*@"));
      assert.equal(given, undefined);
      assert.doesNotMatch(said, /STGSECRET|neon\.tech|ep-stg|neondb/i);
    }
    for (const url of [stgQa, stgQa + "/", "postgresql://o:QASECRET@ep-stg-pooler.neon.tech/FFC_QA"]) {
      assert.equal(dev({ FFC_DEV_DATABASE_URL: url }).status, 0, url);
      assert.equal(dev({ FFC_LEADS_QA_DATABASE_URL: url }, "--db=qa").status, 0, url);
    }
    // Each staging name alone protects the database.
    for (const [name, value] of Object.entries(staging)) {
      writeFileSync(join(top, ".env"), `${name}="${value}"\n`);
      const { status, said } = dev({ FFC_DEV_DATABASE_URL: stgDirect });
      assert.equal(status, 1, name);
      assert.ok(said.includes(`same database as ${name},`), said);
    }
  } finally { undo(); }
});

test("a staging name set in the shell protects it too, and production stays refused by host alone", () => {
  const said = dev({ FFC_STAGING_APP_DATABASE_URL: stgApp, FFC_DEV_DATABASE_URL: stgDirect });
  assert.equal(said.status, 1);
  // Production: any database on the host, including ffc_qa and a missing name.
  for (const url of ["postgres://a:b@ep-prod.neon.tech/ffc_qa", "postgres://a:b@ep-prod.neon.tech", "postgres://a:b@ep-back-pooler.neon.tech/anything"]) assert.equal(dev({ FFC_DEV_DATABASE_URL: url }).status, 1, url.replace(/:[^@]*@/, ":*@"));
});

test("the rehearsal refuses the staging app database (its name does not say QA) and still takes ffc_qa", () => {
  const undo = withStaging(staging);
  try {
    const run = (url: string) => spawnSync(process.execPath, [join(app, "scripts/rehearse-deploy.mjs")], { encoding: "utf8", env: { PATH: process.env.PATH, FFC_LEADS_QA_DATABASE_URL: url } });
    const no = run(stgDirect);
    assert.equal(no.status, 1);
    assert.match(no.stdout, /refused/);
    assert.doesNotMatch(no.stdout + no.stderr, /STGSECRET|neon\.tech|ep-stg/);
    assert.doesNotMatch(run(stgQa).stdout, /refused/);
  } finally { undo(); }
});

test("a staging value with no path protects the user-name database too; an unreadable staging value refuses everything; ?database= and ?db= are refused", () => {
  const undo = withStaging({ FFC_STAGING_APP_DATABASE_URL: "postgresql://ffc_owner:STGSECRET@ep-stg.neon.tech" });
  try {
    assert.equal(dev({ FFC_DEV_DATABASE_URL: "postgresql://o:x@ep-stg.neon.tech/ffc_owner" }).status, 1);
    assert.equal(dev({ FFC_DEV_DATABASE_URL: "postgresql://o:x@ep-stg.neon.tech/neondb" }).status, 1);
    assert.equal(dev({ FFC_DEV_DATABASE_URL: stgQa }).status, 0);
  } finally { undo(); }
  const undoBad = withStaging({ FFC_STAGING_APP_DATABASE_URL: "not a url" });
  try {
    const run = dev({ FFC_DEV_DATABASE_URL: stgQa });
    assert.equal(run.status, 1);
    assert.match(run.said, /FFC_STAGING_APP_DATABASE_URL cannot be read/);
  } finally { undoBad(); }
  for (const p of ["database", "db", "dbname"]) assert.equal(dev({ FFC_DEV_DATABASE_URL: `${stgQa}?${p}=neondb` }).status, 1, p);
});
