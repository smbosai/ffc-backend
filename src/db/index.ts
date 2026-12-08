import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema";

let _db: ReturnType<typeof makeDb> | null = null;
function makeDb() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  return drizzle(neon(url), { schema });
}
/** Lazy: importing this file never needs the env var; the first query does. */
export function db() {
  return (_db ??= makeDb());
}
export const hasDatabase = () => Boolean(process.env.DATABASE_URL);
