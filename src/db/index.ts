import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema";

let _db: ReturnType<typeof makeDb> | null = null;
function makeDb() {
  const url = process.env.FFC_LEADS_DATABASE_URL;
  if (!url) throw new Error("FFC_LEADS_DATABASE_URL is not set");
  return drizzle(neon(url), { schema });
}
/** Tests only: run the real queries and real sign-in against an in-memory Postgres. Refused in production. */
export function useTestDb(testDb: unknown) {
  if (process.env.NODE_ENV === "production") throw new Error("useTestDb is for tests only");
  _db = testDb as ReturnType<typeof makeDb>;
}

/** Lazy: importing this file never needs the env var; the first query does. */
export function db() {
  return (_db ??= makeDb());
}
