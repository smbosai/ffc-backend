// Dev server. By default: in-memory fake data, no .env, no database.
// Usage: node scripts/dev.mjs [-p 3220]
// A database only when you ask: FFC_DEV_DATABASE_URL=… in the shell, or --db=qa (FFC_LEADS_QA_DATABASE_URL). Then the
// workspace .env is read too (Next only reads .env inside this folder), without any database setting or mail key in it.
// FFC_ENV_FILE overrides the search. A production database is refused (scripts/db-guard.mjs).
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chooseDatabase, isDbSetting, readEnvFile } from "./db-guard.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const files = [process.env.FFC_ENV_FILE, resolve(root, "../../../.env"), resolve(root, "../.env")].filter((f) => f && existsSync(f));
const sample = process.env.FFC_SAMPLE_DATA === "1";
const db = sample ? { url: "" } : chooseDatabase({ argv, env: process.env, root, files });
if (db.error) { console.error(db.error); process.exit(1); }

const env = { ...process.env };
const local = [".env.development.local", ".env.local", ".env.development", ".env"].map((f) => resolve(root, f));
// Blank, not deleted: Next does not let a .env file in this folder replace a variable that is already there.
for (const source of [process.env, ...[...files, ...local].map(readEnvFile)])
  for (const [name, value] of Object.entries(source)) if (isDbSetting(name, value)) env[name] = "";
env.FFC_LEADS_DATABASE_URL = db.url;
env.RESEND_API_KEY ??= ""; // no real email from a dev server: only a key typed in the shell sends, never one from a .env file
if (db.url) {
  for (const [name, value] of Object.entries(files.length ? readEnvFile(files[0]) : {})) if (!isDbSetting(name, value)) env[name] ??= value;
  console.warn(`Dev server on the database in ${db.from}.`);
} else console.warn("Sample mode: in-memory fake data, no database, no workspace .env. For a database: --db=qa or FFC_DEV_DATABASE_URL.");

const args = argv.filter((a) => !a.startsWith("--db"));
spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-H", env.FFC_DEV_HOST || "0.0.0.0", ...(args.length ? args : ["-p", "3220"])], { cwd: root, env, stdio: "inherit" })
  .on("exit", (c) => process.exit(c ?? 0));
