// Database errors carry personal data: drizzle's "Failed query: <sql> params: <values>", and the Postgres error under it
// (.detail = 'Key (phone)=(…) already exists', .where, .query). console.error prints the whole cause chain, so nothing may
// log, rethrow or attach one of those. Everything that logs an error goes through safeLog(); the database handle throws
// scrub()bed errors only (src/db/guard.ts). What survives is a fixed label, the SQLSTATE code and the constraint/table name.

/** The only error a database failure leaves the db layer as. No cause, no query, no params, no message from the original. */
export class DbError extends Error {
  code?: string;
  constraint?: string;
  table?: string;
  constructor(code?: string, constraint?: string, table?: string, frames = "") {
    super(code ? `database error ${code}` : "database error");
    this.name = "DbError";
    this.code = code; this.constraint = constraint; this.table = table;
    // Stack frames are file paths only; the first lines of the original stack hold its message, so they are not copied.
    if (frames) this.stack = `${this.name}: ${this.message}\n${frames}`;
  }
}

type Loose = { name?: unknown; message?: unknown; code?: unknown; severity?: unknown; query?: unknown; params?: unknown; cause?: unknown; constraint?: unknown; table?: unknown; stack?: unknown; constructor?: { name?: unknown } };
const SQLSTATE = /^[0-9A-Z]{5}$/;
const IDENT = /^[A-Za-z0-9_$]{1,63}$/;
const CODE = /^([0-9A-Z]{5}|[A-Z][A-Z0-9_]{2,39})$/; // SQLSTATE or a Node code such as ECONNRESET
const NAME = /^[A-Za-z][A-Za-z0-9]{0,39}$/;
const pick = (v: unknown, re: RegExp) => (typeof v === "string" && re.test(v) ? v : undefined);

/** Is this a failure from the database or its driver (drizzle's wrapper or the Postgres error itself)? */
export function isDbFailure(e: unknown): boolean {
  if (e instanceof DbError) return true;
  if (!e || typeof e !== "object") return false;
  const x = e as Loose;
  if (x.constructor?.name === "DrizzleQueryError" || ("query" in x && "params" in x)) return true;
  if (typeof x.message === "string" && x.message.startsWith("Failed query:")) return true;
  if (typeof x.severity === "string" && typeof x.code === "string") return true; // pg / Neon / PGlite error shape
  return isDbFailure(x.cause);
}

/** A new error holding the label, SQLSTATE code and constraint/table name of a database failure: nothing else. */
export function scrub(e: unknown): DbError {
  if (e instanceof DbError) return e;
  const x = (e ?? {}) as Loose, inner = (x.cause && typeof x.cause === "object" ? x.cause : x) as Loose;
  const frames = typeof x.stack === "string" ? x.stack.split("\n").filter((l) => /^\s+at /.test(l)).join("\n") : "";
  return new DbError(pick(inner.code, SQLSTATE) ?? pick(x.code, SQLSTATE), pick(inner.constraint, IDENT) ?? pick(x.constraint, IDENT), pick(inner.table, IDENT) ?? pick(x.table, IDENT), frames);
}

/** The one place an error is logged: a fixed event label plus name, code, constraint and table. Never a message, a cause or a stack. */
export function safeLog(event: string, e: unknown, extra: Record<string, string | undefined> = {}) {
  const s = (isDbFailure(e) ? scrub(e) : e) as Loose;
  const line: Record<string, string | undefined> = { event, name: (e instanceof DbError || isDbFailure(e)) ? "DbError" : pick(s?.name, NAME) ?? "Error", code: pick(s?.code, CODE), constraint: pick(s?.constraint, IDENT), table: pick(s?.table, IDENT) };
  for (const [k, v] of Object.entries(extra)) if (v !== undefined) line[k] = pick(v, /^[\w/[\].-]{1,120}$/) ?? "?";
  console.error(JSON.stringify(line));
}
