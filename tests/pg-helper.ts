// A real Postgres in memory (PGlite) built only from the repo's migrations, with the migrator a deploy uses: a schema
// change with no migration fails the tests that need it.
import type { PGlite as PGliteType } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { join } from "node:path";
import * as schema from "../src/db/schema";

const dir = join(__dirname, "..", "drizzle");

// Never skip quietly: a database test that cannot run must fail and say why.
function load(): typeof PGliteType {
  try {
    return (require("@electric-sql/pglite") as { PGlite: typeof PGliteType }).PGlite; // eslint-disable-line @typescript-eslint/no-require-imports
  } catch (e) {
    throw new Error(`DATABASE TESTS CANNOT RUN: @electric-sql/pglite is not installed here. Run "npm ci --ignore-scripts" in this checkout. (${(e as Error).message.split("\n")[0]})`);
  }
}

export async function testDb() {
  const PGlite = load();
  const pg = new PGlite();
  const db = drizzle(pg, { schema });
  await migrate(db, { migrationsFolder: dir });
  return { pg, db };
}
