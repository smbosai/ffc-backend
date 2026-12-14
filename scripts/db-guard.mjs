// Which database a developer script may use. No script ever takes one from a .env file by itself:
//   FFC_DEV_DATABASE_URL set in the shell, or --db=qa (FFC_LEADS_QA_DATABASE_URL only).
// A URL on the same host as the production databases is refused. The staging app database is refused too, but only that
// database: one Neon project has one host for all its databases, and the QA database (ffc_qa) lives beside it on that host.
// Nothing here prints a URL, a host or a database name.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseEnv } from "node:util";

const PRODUCTION = ["FFC_LEADS_DATABASE_URL", "FFC_LEADS_DATABASE_URL_UNPOOLED", "FFC_BACKEND_DATABASE_URL", "FFC_BACKEND_DATABASE_URL_UNPOOLED"];

// Protected by host AND database name (the QA database shares the staging host).
const STAGING = ["FFC_STAGING_DATABASE_URL", "FFC_STAGING_DATABASE_URL_UNPOOLED", "FFC_STAGING_APP_DATABASE_URL"];

export const isDbSetting = (name, value = "") => /DATABASE|POSTGRES|NEON|^PG(HOST|HOSTADDR|PORT|USER|PASSWORD|SERVICE)$/i.test(name) || /^\s*postgres(ql)?:/i.test(value);

/** The Neon endpoint a URL points at: its host, pooled or not. "" if it cannot be read. */
export const endpoint = (url) => {
  try { return decodeURIComponent(new URL(url).hostname).toLowerCase().replace(/\.$/, "").replace(/^([^.]+)-pooler(?=\.|$)/, "$1"); } catch { return ""; }
};

/** The database name a URL connects to: decoded once, trailing "/" dropped, lower case. [] if it cannot be read or is missing.
 *  A name that still holds a "%" after one decode is refused: some drivers decode the path twice ("neon%2564b" is "neondb"). A
 *  PROTECTED url with no name in its path counts as "neondb" or its user name (libpq's rule), so it protects both. */
export const databases = (url, protectedUrl = false) => {
  try {
    const u = new URL(url);
    const name = decodeURIComponent(u.pathname.replace(/^\/+/, "").replace(/\/+$/, "")).toLowerCase();
    if (name.includes("%")) return [];
    if (name) return [name];
    return protectedUrl ? ["neondb", decodeURIComponent(u.username).toLowerCase()].filter(Boolean) : [];
  } catch { return []; }
};

// A file that is there but cannot be read throws: without it the production host is unknown.
export const readEnvFile = (file) => (existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {});

/** Every .env file in the app folder and above it. */
function envFilesAbove(root) {
  const files = [];
  for (let dir = resolve(root); ; dir = dirname(dir)) {
    let names = [];
    try { names = readdirSync(dir); } catch { /* a folder we may not list has no file we could load either */ }
    files.push(...names.filter((n) => /^\.env(\..+)?$/.test(n) && !n.endsWith(".example")).map((n) => join(dir, n)));
    if (dirname(dir) === dir) return files;
  }
}

/** Why this URL may not be used by a developer script, or "" if it may. */
export function urlRefusal(url, root, env = {}) {
  let u;
  try { u = new URL(url); } catch { return "it is not a database URL"; }
  if (!/^postgres(ql)?:$/.test(u.protocol) || !u.hostname) return "it is not a postgres URL";
  // Each of these can send the connection somewhere other than the host in the URL (options carries Neon's endpoint=).
  if (["host", "hostaddr", "options", "dbname", "database", "db"].some((p) => u.searchParams.has(p))) return "it names a second destination (?host=, ?hostaddr=, ?options=, ?dbname=, ?database= or ?db=)";
  if (!endpoint(url)) return "its host cannot be read";
  let sources;
  try { sources = [env, ...[...envFilesAbove(root), env.FFC_ENV_FILE].filter(Boolean).map(readEnvFile)]; } catch { return "a .env file cannot be read, so the production host is unknown"; }
  for (const source of sources) for (const name of PRODUCTION) {
    if (!source[name]) continue;
    if (!endpoint(source[name])) return `${name} cannot be read as a URL, so the hosts cannot be compared`;
    if (endpoint(source[name]) === endpoint(url)) return `it is on the same host as ${name}, a production database`;
  }
  for (const source of sources) for (const name of STAGING) {
    if (!source[name]) continue;
    if (!endpoint(source[name]) || !databases(source[name], true).length) return `${name} cannot be read as a URL, so it cannot be compared`;
    if (endpoint(source[name]) !== endpoint(url)) continue;
    const mine = databases(url);
    // On the staging host a missing or unreadable name is not guessed at: the driver may fall back to PGDATABASE.
    if (!mine.length) return "its database name is missing or cannot be read, and it is on the staging host";
    if (mine.some((d) => databases(source[name], true).includes(d))) return `it is the same database as ${name}, the staging app database`;
  }
  return "";
}

/** The database asked for: { url, from } ("" = none, sample data) or { error }. */
export function chooseDatabase({ argv, env, root, files = [] }) {
  const flags = argv.filter((a) => a.startsWith("--db"));
  if (flags.some((a) => a !== "--db=qa")) return { error: "the only --db option is --db=qa" };
  const direct = (env.FFC_DEV_DATABASE_URL ?? "").trim();
  if (flags.length && direct) return { error: "both --db=qa and FFC_DEV_DATABASE_URL are set: use one" };
  let url = direct, from = direct ? "FFC_DEV_DATABASE_URL" : "";
  if (flags.length) {
    from = "FFC_LEADS_QA_DATABASE_URL";
    url = (env[from] || files.map((f) => readEnvFile(f)[from]).find(Boolean) || "").trim();
    if (!url) return { error: "--db=qa, but FFC_LEADS_QA_DATABASE_URL is not set" };
  }
  const why = url ? urlRefusal(url, root, env) : "";
  return why ? { error: `${from} refused: ${why}` } : { url, from };
}
