// The steps of scripts/rehearse-deploy.mjs (run through it: it checks the database and sets a clean environment). Under
// tests/ because it uses the test-only database, which nothing that ships may import.
/* eslint-disable @typescript-eslint/no-require-imports -- app code is loaded only after the database is chosen */
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const QA = process.env.FFC_REHEARSE_URL ?? "";
const PRETEND = process.argv.includes("--pretend-merged");
const doc = readFileSync(join(root, "docs/DEPLOY.md"), "utf8");
const appPassword = randomBytes(24).toString("base64url");
const clean = (s: string) => s.replace(/postgres(ql)?:\/\/\S+/g, "[database url]").replaceAll(appPassword, "[password]").split("\n")[0].slice(0, 300);

let failed = 0, broken = false;
const say = (mark: "PASS" | "FAIL" | "SKIP" | "NOTE", name: string, why = "") => { if (mark === "FAIL") failed = 1; console.log(`${mark}  ${name}${why ? `: ${why}` : ""}`); };
/** One step. `needs`: later steps are skipped if this one fails. The step returns a short note, or throws. */
async function step(name: string, run: () => Promise<string | void>, needs = true) {
  if (broken) return say("SKIP", name, "an earlier step it needs failed");
  try { say("PASS", name, (await run()) || ""); }
  catch (e) { say("FAIL", name, clean((e as { cause?: Error }).cause?.message ?? (e as Error).message)); if (needs) broken = true; }
}
function must(ok: unknown, why: string): asserts ok { if (!ok) throw new Error(why); }

type Rows = Record<string, unknown>[];
interface Target { name: string; query(sql: string): Promise<Rows>; exec(sql: string): Promise<void>; role(name: string | null): Promise<void>; migrate(): Promise<void>; connectApp(): Promise<void> }

async function pgliteTarget(): Promise<Target> {
  const { PGlite } = require("@electric-sql/pglite") as typeof import("@electric-sql/pglite");
  const pg = new PGlite();
  const schema = require("../../src/db/schema");
  const { drizzle } = require("drizzle-orm/pglite") as typeof import("drizzle-orm/pglite");
  const db = drizzle(pg, { schema });
  // The Neon roles DEPLOY.md assumes: an owner that holds the database and schema, and Neon's superuser group.
  await pg.exec(`create role neon_superuser nologin; create role ffc_owner nologin createrole;
    alter database ${(await pg.query<{ d: string }>("select current_database() d")).rows[0].d} owner to ffc_owner; alter schema public owner to ffc_owner;`);
  await pg.exec("set role ffc_owner");
  return {
    name: "in-memory Postgres (PGlite)",
    query: async (q) => (await pg.query(q)).rows as Rows,
    exec: async (q) => { await pg.exec(q); },
    role: async (r) => { await pg.exec(`reset role; ${r ? `set role ${r}` : "set role ffc_owner"}`); },
    migrate: async () => { await (require("drizzle-orm/pglite/migrator") as typeof import("drizzle-orm/pglite/migrator")).migrate(db, { migrationsFolder: join(root, "drizzle") }); },
    connectApp: async () => { await pg.exec("reset role; set role ffc_app"); (require("../../src/db") as typeof import("../../src/db")).useTestDb(db); },
  };
}

async function neonTarget(url: string): Promise<Target> {
  const { Pool } = require("@neondatabase/serverless") as typeof import("@neondatabase/serverless");
  const owner = new Pool({ connectionString: url, max: 1 });
  const app = new URL(url);
  app.username = "ffc_app"; app.password = appPassword;
  const [first, ...rest] = app.hostname.split(".");
  app.hostname = [`${first}-pooler`, ...rest].join("."); // the app uses the pooled address
  let current = owner;
  const query = async (q: string) => (await current.query(q)).rows as Rows;
  return {
    name: "the QA database",
    query,
    exec: async (q) => { await current.query(q); },
    role: async (r) => { current = r === "ffc_app" ? new Pool({ connectionString: app.href, max: 1 }) : owner; },
    // Literally the command in DEPLOY.md.
    migrate: async () => {
      const run = spawnSync(process.execPath, [join(root, "node_modules/drizzle-kit/bin.cjs"), "migrate"], { cwd: root, encoding: "utf8", env: { PATH: process.env.PATH, FFC_LEADS_DATABASE_URL_UNPOOLED: url } });
      must(run.status === 0, `drizzle-kit migrate failed: ${(run.stderr || run.stdout).trim().split("\n").at(-1)}`);
    },
    connectApp: async () => { process.env.FFC_LEADS_DATABASE_URL = app.href; },
  };
}

/** The ```sql blocks of DEPLOY.md, by a phrase one of their statements has: the rehearsal runs what the document says. */
function sqlBlock(has: string): string[] {
  const block = [...doc.matchAll(/```sql\n([\s\S]*?)```/g)].map((m) => m[1]).find((b) => b.includes(has));
  must(block, `docs/DEPLOY.md has no SQL block with "${has}"`);
  return block.replace(/--[^\n]*/g, "").split(";").map((s) => s.trim()).filter(Boolean);
}
const statements = (file: string) => readFileSync(file, "utf8").split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean);

async function main() {
  const target = QA ? await neonTarget(QA) : await pgliteTarget();
  console.log(`Rehearsing docs/DEPLOY.md on ${target.name}. Fake people only.`);

  await step("the database is empty", async () => {
    const [r] = await target.query("select count(*)::int n from pg_tables where schemaname not in ('pg_catalog','information_schema')");
    must(r.n === 0, `it already has ${r.n} tables: use a new, empty one`);
  });
  await step("§3 every migration applies from zero, in order", async () => {
    const files = readdirSync(join(root, "drizzle")).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
    const journal = (JSON.parse(readFileSync(join(root, "drizzle/meta/_journal.json"), "utf8")) as { entries: { tag: string }[] }).entries.map((e) => `${e.tag}.sql`);
    const stray = files.filter((f) => !journal.includes(f));
    must(!stray.length, `not in the journal, so never applied: ${stray.join(", ")}`);
    await target.migrate();
    return `${journal.length} migrations`;
  });

  // The code must not be ahead of the migrations.
  const { generateDrizzleJson, generateMigration } = require("drizzle-kit/api") as typeof import("drizzle-kit/api");
  const latest = readdirSync(join(root, "drizzle/meta")).filter((n) => n.endsWith("_snapshot.json")).sort().at(-1)!;
  const missing = broken ? [] : await generateMigration(JSON.parse(readFileSync(join(root, "drizzle/meta", latest), "utf8")), generateDrizzleJson(require("../../src/db/schema")));
  await step("§3 the migrations hold every table and column the code uses", async () => {
    const tables = missing.flatMap((s) => /^CREATE TABLE "(\w+)"/.exec(s)?.[1] ?? []);
    must(!missing.length, `${missing.length} statements have no migration${tables.length ? ` (new tables: ${tables.join(", ")})` : ""}. Run "npm run db:generate" at merge`);
  }, !PRETEND);
  const manual = readdirSync(join(root, "drizzle/manual")).filter((f) => f.endsWith(".sql")).sort();
  const absent: string[] = [];
  if (PRETEND && !broken) for (const s of missing) await target.exec(s);
  await step("§3 the hand-written guards (drizzle/manual) are in the migrations", async () => {
    for (const f of manual) {
      const fn = /function\s+(\w+)\s*\(/i.exec(readFileSync(join(root, "drizzle/manual", f), "utf8"))?.[1];
      if (fn && !(await target.query(`select 1 from pg_proc where proname = '${fn}'`)).length) absent.push(f);
    }
    must(!absent.length, `no migration creates: ${absent.join(", ")}. Add them with "drizzle-kit generate --custom" at merge`);
  }, !PRETEND);
  if (PRETEND && !broken) {
    for (const f of absent) for (const s of statements(join(root, "drizzle/manual", f))) await target.exec(s);
    if (missing.length || absent.length) say("NOTE", "--pretend-merged", "the missing pieces were created so the rest can be rehearsed. This is NOT the real migration");
  }

  // Roles come before the backfill: the backfill connects with the app's own URL, which is this role's.
  await step("§4 create the app role and grants", async () => {
    for (const s of sqlBlock("CREATE ROLE ffc_app")) await target.exec(s.replace(/'<[^>]*>'/, `'${appPassword}'`));
    await target.exec("do $$ begin if not exists (select 1 from pg_roles where rolname = 'ffc_maintenance') then create role ffc_maintenance nologin; end if; end $$");
    const extra = /`(REVOKE [^`]*firm_terms[^`]*;)`/.exec(doc.replace(/\n\s*/g, " "))?.[1];
    must(extra, "docs/DEPLOY.md has no REVOKE for firm_terms");
    await target.exec(extra);
  });
  await step("§4 grant check: the app cannot change the audit log or create tables", async () => {
    const [audit, schemaRow, owned] = await Promise.all(sqlBlock("has_table_privilege").map((q) => target.query(q)));
    must([...Object.values(audit[0]), ...Object.values(schemaRow[0])].every((v) => v === false), "a privilege that must be false is true");
    must(Number(owned[0].count) === 0, "ffc_app owns a table");
  }, false);
  await step("§4 ownership proof: the app owns nothing and is in no owning role", async () => {
    const queries = sqlBlock("pg_database WHERE datname");
    const bad: number[] = [];
    for (const [i, q] of queries.entries()) if (Number((await target.query(q))[0].count) !== 0) bad.push(i + 1);
    must(!bad.length, `query ${bad.join(", ")} of ${queries.length} is not 0`);
    return `${queries.length} queries, all 0`;
  }, false);
  await step("§4 insert-only triggers are in place", async () => {
    const rows = await target.query("select tgname from pg_trigger where tgfoid = 'ffc_insert_only'::regproc");
    must(rows.length === 4, `${rows.length} triggers, expected 4`);
  }, false);

  await step("§4 the app connects as ffc_app", async () => {
    await target.role("ffc_app");
    must((await target.query("select current_user u"))[0].u === "ffc_app", "current_user is not ffc_app");
    await target.connectApp();
  });
  const refuses = async (queries: string[]) => {
    for (const q of queries) must(await target.exec(q).then(() => false, () => true), `allowed: ${q}`);
  };
  await step("§4 as the app: audit rows and terms cannot be changed or removed", () =>
    refuses(["update audit_events set actor = 'x'", "delete from audit_events", "update firm_terms set created_by = 'x'", "delete from terms_acceptances"]), false);

  // ---- from here the app itself runs, connected as ffc_app
  const need = <T>(path: string) => require(path) as T;
  await step("§3 do-not-contact backfill copies earlier stops, once", async () => {
    const { db, withTxDb } = need<typeof import("../../src/db")>("../../src/db");
    const { auditEvents } = need<typeof import("../../src/db/schema")>("../../src/db/schema");
    const { backfillDnc } = need<typeof import("../../src/lib/repo/do-not-contact")>("../../src/lib/repo/do-not-contact");
    const { parseIntake } = need<typeof import("../../src/lib/validate")>("../../src/lib/validate");
    const { store } = need<typeof import("../../src/lib/store")>("../../src/lib/store");
    const parsed = parseIntake({ name: "FAKE Stopped Person", phone: "(555) 010-0199", consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", source: { state: "FL", lang: "en" } });
    must(parsed.ok, "seed lead refused");
    const lead = await store.create(parsed.value, "website", { ip: "", userAgent: "" });
    await db().insert(auditEvents).values({ leadId: lead.id, actor: "system:old", action: "sms.opt_out", detail: {} }); // as recorded before the list existed
    const run = () => withTxDb((d) => d.transaction((tx) => backfillDnc(tx)));
    const first = await run(), second = await run();
    must(first.added === 1 && second.added === 0, `added ${first.added} then ${second.added}, expected 1 then 0`);
    return "1 seeded stop added, 0 on a second run";
  }, false);

  const call = (path: string, method: string, headers: Record<string, string>, body?: unknown, params?: Record<string, string>) => {
    const route = need<Record<string, (r: Request, c?: unknown) => Promise<Response>>>(`../../src/app/api/v1/${path}/route`);
    return route[method](new Request(`http://localhost:3000/api/v1/${path}`, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }), params && { params: Promise.resolve(params) });
  };
  const ok = async (res: Promise<Response>) => {
    const r = await res, data = (await r.json().catch(() => ({}))) as Record<string, never>;
    must(r.status < 300, `${r.status} ${(data as { error?: string }).error ?? ""}`);
    return data;
  };
  const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
  const password = randomBytes(18).toString("base64url");
  const signIn = async (email: string) => {
    const { getAuth } = need<typeof import("../../src/lib/auth")>("../../src/lib/auth");
    const token = (await getAuth().api.signInEmail({ body: { email, password }, returnHeaders: true })).headers.get("set-auth-token");
    must(token, "no session");
    // Stands in for scanning the code with an authenticator app, which a script cannot do.
    const { db } = need<typeof import("../../src/db")>("../../src/db");
    const { user } = need<typeof import("../../src/db/schema")>("../../src/db/schema");
    const { eq } = need<typeof import("drizzle-orm")>("drizzle-orm");
    await db().update(user).set({ twoFactorEnabled: true }).where(eq(user.email, email));
    return token;
  };

  let admin = "", owner = "", firm = "", today = "";
  await step("§5 first admin (two-step set-up stood in for)", async () => {
    const { makeAuth } = need<typeof import("../../src/lib/auth")>("../../src/lib/auth");
    const { makeStaff } = need<typeof import("../../src/lib/staff")>("../../src/lib/staff");
    const made = await makeAuth({ allowSignUp: true }).api.signUpEmail({ body: { email: "rehearsal-admin@example.com", name: "FAKE Admin", password } });
    await makeStaff(made.user.id, "admin");
    admin = await signIn("rehearsal-admin@example.com");
    today = new Date().toISOString().slice(0, 10);
  });
  await step("a firm, its license and its terms", async () => {
    const a = (await ok(call("attorneys", "POST", bearer(admin), { firm: "FAKE Rehearsal Firm", states: ["FL"], languages: ["en"], allAccidentTypes: true }))) as unknown as { attorney: { id: string } };
    firm = a.attorney.id;
    await ok(call("attorneys/[id]/licences", "POST", bearer(admin), { state: "FL", holder: "FAKE Holder", number: "FAKE-1", verifiedOn: today, via: "rehearsal" }, { id: firm }));
    await ok(call("attorneys/[id]/terms", "POST", bearer(admin), { effectiveOn: today, leadFeeCents: 10000 }, { id: firm }));
  });
  await step("invite the firm's owner, who accepts it and the terms", async () => {
    const sent = (await ok(call("attorneys/[id]/members", "POST", bearer(admin), { email: "rehearsal-owner@example.com", name: "FAKE Owner", role: "owner" }, { id: firm }))) as unknown as { token?: string };
    must(sent.token, "no link (email is off in a rehearsal, so the admin should get one)");
    await ok(call("practice/invites/accept", "POST", {}, { token: sent.token, password }));
    owner = await signIn("rehearsal-owner@example.com");
    const view = (await ok(call("practice/billing", "GET", bearer(owner)))) as unknown as { versions: { version: number; hash: string }[] };
    await ok(call("practice/billing", "POST", bearer(owner), { version: view.versions[0].version, hash: view.versions[0].hash }));
  });

  const intake = { "x-ffc-intake-secret": process.env.FFC_LEADS_INTAKE_SECRET! };
  const websiteLead = async (phone: string) => {
    const r = (await ok(call("leads", "POST", { ...intake, "idempotency-key": randomUUID() }, { name: "FAKE Website Person", phone, consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", source: { state: "FL", lang: "en" } }))) as unknown as { id: string };
    await ok(call("leads/[id]", "PATCH", bearer(admin), { status: "qualified" }, { id: r.id }));
    return r.id;
  };
  const sendAndAcknowledge = async (lead: string) => {
    await ok(call("leads/[id]/referrals", "POST", bearer(admin), { attorneyId: firm, method: "portal" }, { id: lead }));
    const home = (await ok(call("practice/referrals", "GET", bearer(owner)))) as unknown as { referrals: { id: string; acknowledgedAt: string }[] };
    const waiting = home.referrals.find((r) => !r.acknowledgedAt);
    must(waiting, "the firm does not see the lead");
    await ok(call("practice/referrals/[id]", "POST", bearer(owner), { action: "acknowledge" }, { id: waiting.id }));
  };
  const ledger = async () => ((await ok(call("practice/billing", "GET", bearer(owner)))) as unknown as { ledger: { type: string; amountCents: number }[] }).ledger;
  const sum = async () => (await ledger()).reduce((n, c) => n + c.amountCents, 0);

  let first = "";
  await step("website lead -> sent to the firm -> acknowledged -> fee in the ledger", async () => {
    first = await websiteLead("(555) 010-0101");
    await sendAndAcknowledge(first);
    must((await sum()) === 10000, `ledger is ${await sum()} cents, expected 10000`);
  });
  await step("take the lead back -> the fee is credited", async () => {
    await ok(call("leads/[id]", "PATCH", bearer(admin), { status: "closed_lost", reason: "client_has_lawyer" }, { id: first }));
    must((await ledger()).some((c) => c.type === "credit" && c.amountCents === -10000), "no credit row");
    must((await sum()) === 0, "the ledger does not net to 0");
  });
  await step("a second lead, kept -> the month's invoice is drafted and issued", async () => {
    await sendAndAcknowledge(await websiteLead("(555) 010-0102"));
    await ok(call("billing/invoices", "POST", bearer(admin), { period: today.slice(0, 7) }));
    const list = (await ok(call("billing/invoices", "GET", bearer(admin)))) as unknown as { invoices: { id: string; totalCents: number }[] };
    must(list.invoices.length === 1, `${list.invoices.length} invoices, expected 1`);
    const issued = (await ok(call("billing/invoices/[id]", "POST", bearer(admin), { action: "issue" }, { id: list.invoices[0].id }))) as unknown as { invoice: { number: string; totalCents: number } };
    must(issued.invoice.number, "no invoice number");
    must(issued.invoice.totalCents === 10000, `total is ${issued.invoice.totalCents} cents, expected 10000`);
    return `invoice ${issued.invoice.number}`;
  });

  // A row guard only fires on rows, so this runs once there are some.
  await step("as the app: charges and issued invoices cannot be rewritten or removed", async () => {
    await refuses(["delete from charges", "update charges set amount_cents = 1", "delete from invoices", "update invoices set number = 'x'"]);
  }, false);

  await step("§8 smoke test lead (the website's part is stood in for)", async () => {
    const { smoke } = (await import("../../scripts/smoke.mjs" as string)) as { smoke: (env: NodeJS.ProcessEnv | Record<string, string>, o: object) => Promise<number> };
    const lines: string[] = [];
    const fetchImpl = async (url: string, init: RequestInit = {}) => {
      const u = new URL(url), headers = init.headers as Record<string, string>;
      if (u.pathname === "/api/lead") {
        const body = JSON.parse(String(init.body));
        const saved = await call("leads", "POST", { ...intake, ...headers, "idempotency-key": body.submissionId }, { ...body, consentVersion: "2026-12-v1", lang: "en" });
        return saved.ok ? Response.json({ ok: true }) : saved; // the website answers 200 once the app has the lead
      }
      const route = need<{ GET: (r: Request) => Promise<Response> }>(`../../src/app${u.pathname}/route`);
      return route.GET(new Request(url, { headers }));
    };
    const code = await smoke({ FFC_SMOKE_SITE_URL: "https://site.rehearsal.invalid", FFC_SMOKE_APP_URL: "https://app.rehearsal.invalid", FFC_SMOKE_TOKEN: process.env.FFC_SMOKE_TOKEN! }, { fetchImpl, log: (l: string) => lines.push(l), sleep: async () => {} });
    must(code === 0, lines.filter((l) => l.startsWith("FAIL")).join("; "));
    return lines.filter((l) => l.startsWith("PASS")).length + " smoke checks";
  });

  console.log("Not rehearsed: Vercel settings and crons, real email, a real browser, two requests at the same moment.");
}

main().then(() => { console.log(failed ? "RESULT: FAIL" : "RESULT: PASS"); process.exit(failed); }, (e) => { console.log(`FAIL  rehearsal stopped: ${clean((e as Error).message)}\nRESULT: FAIL`); process.exit(1); });
