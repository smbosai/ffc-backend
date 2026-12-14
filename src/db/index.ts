import { neon, Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { drizzle as drizzlePool, type NeonDatabase } from "drizzle-orm/neon-serverless";
import { guardDb } from "./guard";
import * as schema from "./schema";

let _db: ReturnType<typeof makeDb> | null = null;
function makeDb() {
  const url = process.env.FFC_LEADS_DATABASE_URL;
  if (!url) throw new Error("FFC_LEADS_DATABASE_URL is not set");
  return guardDb(drizzle(neon(url), { schema }));
}
/** Tests only: run the real queries (and sign-in) against a stand-in database; null puts it back. Refused in production. */
export function useTestDb(fake: unknown) {
  if (process.env.NODE_ENV === "production") throw new Error("useTestDb is for tests only");
  _db = _test = fake ? guardDb(fake as object) as ReturnType<typeof makeDb> : null;
}
let _test: ReturnType<typeof makeDb> | null = null;

// Two people merging cases at the same moment can, rarely, wait on each other: Postgres aborts one, which changed
// nothing, so it is simply run once more. Each piece of work here writes in a single transaction.
// KEEP IT SO: nothing inside withTxDb may call outside (email, fetch, after()) before commit, or the retry repeats it.
async function retryDeadlock<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    const err = e as { code?: string; cause?: { code?: string } };
    if ((err.code ?? err.cause?.code) !== "40P01") throw e;
    return run();
  }
}

/**
 * For work that needs a transaction or a row lock. `db()` is Neon over HTTP, which has none: this opens a WebSocket pool
 * for this one piece of work and closes it afterwards. Plain reads and single conditional writes keep using db().
 */
export async function withTxDb<T>(run: (d: NeonDatabase<typeof schema>) => Promise<T>): Promise<T> {
  if (_test) return retryDeadlock(() => run(_test as unknown as NeonDatabase<typeof schema>));
  const url = process.env.FFC_LEADS_DATABASE_URL;
  if (!url) throw new Error("FFC_LEADS_DATABASE_URL is not set");
  const pool = new Pool({ connectionString: url });
  try {
    return await retryDeadlock(() => run(guardDb(drizzlePool(pool, { schema }))));
  } finally {
    await pool.end();
  }
}

/** Lazy: importing this file never needs the env var; the first query does. */
export function db() {
  return (_db ??= makeDb());
}
