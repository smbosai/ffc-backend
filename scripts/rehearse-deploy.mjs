// A dress rehearsal of docs/DEPLOY.md on an EMPTY database, with fake people only. PASS or FAIL per step; exit 1 on any
// FAIL. No secret and no connection string is printed.
//
//   node scripts/rehearse-deploy.mjs                    in-memory Postgres (PGlite), nothing to set up
//   FFC_LEADS_QA_DATABASE_URL=… node --env-file=<temp env file> scripts/rehearse-deploy.mjs      a throwaway Neon database
//
// A real database is used only if its DATABASE NAME says QA (for example "ffc_qa") and it has no tables. The URL must
// be the owner's, unpooled. `--pretend-merged`: where migrations are still to be generated, report the FAIL and then
// create what is missing anyway, so the later steps can be rehearsed before the merge.
// Neon roles are shared by a whole branch: use a separate Neon project or a new branch, never the production one.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** The Neon endpoint a URL points at: its host, pooled or not. "" if it cannot be read. */
const endpoint = (url) => { try { return new URL(url).hostname.toLowerCase().replace(/^([^.]+)-pooler(?=\.|$)/, "$1"); } catch { return ""; } };

/** Why this database may not be used, or "" if it may. Never echoes the URL. */
export function refusal(url, env = {}) {
  let u;
  try { u = new URL(url); } catch { return "not a database URL"; }
  if (!/^postgres(ql)?:$/.test(u.protocol)) return "not a postgres URL";
  if ([env.FFC_LEADS_DATABASE_URL, env.FFC_LEADS_DATABASE_URL_UNPOOLED].includes(url)) return "it is the same as the app's own database URL";
  if (!/(^|[_-])qa([_-]|$)/i.test(decodeURIComponent(u.pathname.slice(1)))) return 'the database name does not say QA (name it like "ffc_qa")';
  if (u.hostname.includes("-pooler")) return "use the direct (unpooled) URL of the owner role";
  // Same host = same Neon branch, whatever the database is called: the roles made here would land beside the real ones.
  if ([env.FFC_LEADS_DATABASE_URL, env.FFC_LEADS_DATABASE_URL_UNPOOLED].some((app) => app && endpoint(app) === endpoint(url))) return "it is on the same host (Neon branch) as the app's own database: use a separate throwaway branch";
  return "";
}

function main() {
  const url = (process.env.FFC_LEADS_QA_DATABASE_URL ?? "").trim();
  const why = url ? refusal(url, process.env) : "";
  if (why) { console.log(`FAIL  database: refused, ${why}. Nothing was touched.\nRESULT: FAIL`); return 1; }
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const secret = () => randomBytes(32).toString("base64url");
  // A clean environment: nothing from this shell reaches the rehearsal except the QA database.
  const env = {
    PATH: process.env.PATH, HOME: process.env.HOME,
    FFC_REHEARSE_URL: url,
    FFC_LEADS_DATABASE_URL: "postgres://rehearsal:rehearsal@localhost:1/rehearsal",
    FFC_LEADS_AUTH_SECRET: secret(), FFC_LEADS_AUTH_URL: "http://localhost:3000", FFC_LEADS_INTAKE_SECRET: secret(),
    FFC_IP_HASH_SALT: secret(), CRON_SECRET: secret(), FFC_SMOKE_TOKEN: secret(),
  };
  const run = spawnSync(process.execPath, [join(root, "node_modules/tsx/dist/cli.mjs"), join(root, "tests/rehearse/steps.cts"), ...process.argv.slice(2)], { cwd: root, env, stdio: "inherit" });
  return run.status ?? 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exitCode = main();
