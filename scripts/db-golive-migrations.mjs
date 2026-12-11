// Rebuilds every migration after the base branch's last one, for the combined database branch.
//   node scripts/db-golive-migrations.mjs [base=main]     then: npm test, and commit drizzle/
// It replays src/db as it stood after each commit on this branch (one migration per merge that changed the schema) and
// puts each hand-written lock right after the migration that creates its table. Needs a clean src/db and drizzle/.
// A database that applied an earlier build of these files cannot be upgraded to a new one. So once they are applied to a
// database that is kept, tag that commit (`git tag db-applied-<where>`): with any such tag this script refuses to run.
// From then on a schema change is one more migration (`npm run db:generate`), never a rebuild.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const base = process.argv[2] ?? "main";
const git = (...a) => execFileSync("git", a, { encoding: "utf8" }).trim();
const kit = (...a) => execFileSync("node_modules/.bin/drizzle-kit", ["generate", ...a], { encoding: "utf8", env: { PATH: process.env.PATH }, stdio: ["ignore", "pipe", "pipe"] });
const sqlFiles = () => readdirSync("drizzle").filter((n) => /^\d{4}_.*\.sql$/.test(n)).sort();
const tables = () => Object.keys(JSON.parse(readFileSync(`drizzle/meta/${readdirSync("drizzle/meta").filter((n) => n.endsWith("_snapshot.json")).sort().at(-1)}`, "utf8")).tables);
const has = (commit, path) => { try { execFileSync("git", ["cat-file", "-e", `${commit}:${path}`], { stdio: "ignore" }); return true; } catch { return false; } };

const applied = git("tag", "--list", "db-applied*").split("\n").filter(Boolean);
if (applied.length) throw new Error(`these migrations have been applied (tag ${applied.join(", ")}): add a new one with "npm run db:generate" instead`);
if (git("status", "--porcelain", "--", "src/db", "drizzle")) throw new Error("src/db or drizzle/ has uncommitted changes");

// The newest version of a hand-written file brought in by a merge (it is removed once folded into a migration).
const manual = (file) => {
  const c = git("log", "--first-parent", "-m", "--diff-filter=AM", "-1", "--format=%H", `${base}..HEAD`, "--", `drizzle/manual/${file}`).split("\n")[0];
  if (!c) throw new Error(`no commit has drizzle/manual/${file}`);
  return git("show", `${c}:drizzle/manual/${file}`) + "\n";
};
const INVOICE_GUARD = "CREATE OR REPLACE FUNCTION ffc_invoice_guard";
const ledger = () => {
  const sql = manual("ledger-guard.sql"), at = sql.indexOf(INVOICE_GUARD);
  if (at < 0) throw new Error("ledger-guard.sql: the invoice guard was not found");
  return { charges: sql.slice(0, at).replace(/--> statement-breakpoint\s*$/, ""), invoices: sql.slice(at) };
};
const locks = [
  { name: "lock_terms", ready: (t) => t.includes("public.firm_terms"), sql: () => manual("insert-only.sql") },
  { name: "lock_audit", ready: (t) => t.includes("public.firm_terms"), sql: () => readFileSync("scripts/sql/audit-insert-only.sql", "utf8") },
  { name: "email_unverify", ready: (_, c) => has(c, "drizzle/manual/email-verified.sql"), sql: () => manual("email-verified.sql") },
  { name: "guard_charges", ready: (t) => t.includes("public.charges"), sql: () => ledger().charges },
  { name: "guard_invoices", ready: (t) => t.includes("public.invoices"), sql: () => ledger().invoices },
];
const other = existingManual().filter((f) => !["insert-only.sql", "email-verified.sql", "ledger-guard.sql"].includes(f));
function existingManual() { try { return readdirSync("drizzle/manual"); } catch { return []; } }
if (other.length) throw new Error(`hand-written SQL this script does not place yet: ${other.join(", ")}`);

for (const f of sqlFiles()) if (!has(base, `drizzle/${f}`)) rmSync(`drizzle/${f}`);
rmSync("drizzle/meta", { recursive: true, force: true });
rmSync("drizzle/manual", { recursive: true, force: true });
git("restore", `--source=${base}`, "--worktree", "--", "drizzle/meta");

const done = new Set();
try {
  for (const c of git("log", "--first-parent", "--reverse", "--format=%H", `${base}..HEAD`).split("\n")) {
    if (!git("diff", "--name-only", `${c}^1`, c, "--", "src/db", "drizzle/manual")) continue;
    const subject = git("log", "-1", "--format=%s", c);
    const name = (subject.match(/merge \w+\/([\w-]+)/)?.[1] ?? "followup").replace(/-/g, "_");
    git("restore", `--source=${c}`, "--worktree", "--", "src/db");
    const before = sqlFiles();
    kit("--name", name);
    const made = sqlFiles().filter((f) => !before.includes(f));
    if (made.length) console.log(`${made[0]}  <- ${subject}`);
    for (const lock of locks) {
      if (done.has(lock.name) || !lock.ready(tables(), c)) continue;
      const had = sqlFiles();
      kit("--custom", "--name", lock.name);
      const file = sqlFiles().find((f) => !had.includes(f));
      writeFileSync(`drizzle/${file}`, lock.sql());
      done.add(lock.name);
      console.log(`${file}  (hand-written)`);
    }
  }
} finally {
  git("restore", "--source=HEAD", "--worktree", "--", "src/db");
}
const before = sqlFiles();
kit("--name", "rest");
for (const f of sqlFiles().filter((n) => !before.includes(n))) console.log(`${f}  <- changes not tied to one merge`);
const missing = locks.filter((l) => !done.has(l.name)).map((l) => l.name);
if (missing.length) throw new Error(`not placed: ${missing.join(", ")}`);
