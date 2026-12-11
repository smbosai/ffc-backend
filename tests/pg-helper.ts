// A real Postgres in memory (PGlite) built from the repo's own migrations, plus whatever the schema has that no
// migration creates yet (a slice's migration is generated at merge time; after that this extra step is empty).
import type { PGlite as PGliteType } from "@electric-sql/pglite";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import { drizzle } from "drizzle-orm/pglite";
import { readdirSync, readFileSync } from "node:fs";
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
  for (const f of readdirSync(dir).filter((n) => /^\d{4}_.*\.sql$/.test(n)).sort())
    for (const sql of readFileSync(join(dir, f), "utf8").split("--> statement-breakpoint")) await pg.exec(sql);
  const latest = readdirSync(join(dir, "meta")).filter((n) => n.endsWith("_snapshot.json")).sort().at(-1)!;
  for (const sql of await generateMigration(JSON.parse(readFileSync(join(dir, "meta", latest), "utf8")), generateDrizzleJson(schema))) await pg.exec(sql);
  // What the schema cannot express (triggers).
  for (const f of readdirSync(join(dir, "manual")).sort()) for (const sql of readFileSync(join(dir, "manual", f), "utf8").split("--> statement-breakpoint")) await pg.exec(sql);
  return { pg, db: drizzle(pg, { schema }) };
}
