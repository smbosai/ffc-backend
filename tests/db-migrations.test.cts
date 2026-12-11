// The migrations from zero: they cover the whole schema, and the hand-written locks hold.
import assert from "node:assert/strict";
import { test } from "node:test";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as schema from "../src/db/schema";
import { testDb } from "./pg-helper";

const dir = join(__dirname, "..", "drizzle");

test("every schema change has a migration", async () => {
  const latest = readdirSync(join(dir, "meta")).filter((n) => n.endsWith("_snapshot.json")).sort().at(-1)!;
  assert.deepEqual(await generateMigration(JSON.parse(readFileSync(join(dir, "meta", latest), "utf8")), generateDrizzleJson(schema)), []);
});

test("the journal and the snapshots form one chain, in order", () => {
  const { entries } = JSON.parse(readFileSync(join(dir, "meta", "_journal.json"), "utf8")) as { entries: { idx: number; tag: string; when: number }[] };
  assert.deepEqual(entries.map((e) => e.tag), readdirSync(dir).filter((n) => n.endsWith(".sql")).sort().map((n) => n.slice(0, -4)));
  let prev = "00000000-0000-0000-0000-000000000000", when = 0;
  for (const e of entries) {
    const snap = JSON.parse(readFileSync(join(dir, "meta", `${String(e.idx).padStart(4, "0")}_snapshot.json`), "utf8")) as { id: string; prevId: string };
    assert.equal(snap.prevId, prev, e.tag);
    assert.ok(e.when > when, `${e.tag} is dated before the one it follows`);
    prev = snap.id; when = e.when;
  }
});

test("after migrating from zero, locked records cannot be changed or removed", async () => {
  const { pg } = await testDb();
  await pg.exec(`
    insert into audit_events (actor, action) values ('t', 'lead.listed');
  `);
  const refused = async (sql: string, why: RegExp) => assert.rejects(pg.exec(sql), why, sql);
  await refused("update audit_events set actor = 'x'", /insert-only/);
  await refused("delete from audit_events", /insert-only/);
  await refused("truncate audit_events", /insert-only/);
  for (const t of ["firm_terms", "terms_acceptances"]) await refused(`truncate ${t} cascade`, /insert-only|never/);
  await refused("truncate charges cascade", /never deleted/);
  await refused("truncate invoices cascade", /never edited/);

  const triggers = (await pg.query<{ t: string; g: string }>("select tgrelid::regclass::text as t, tgname as g from pg_trigger where not tgisinternal order by 1, 2")).rows.map((r) => `${r.t}:${r.g}`);
  assert.deepEqual(triggers, [
    '"user":user_email_unverify', "audit_events:audit_events_insert_only", "audit_events:audit_events_no_truncate",
    "charges:charges_guard", "charges:charges_no_truncate", "firm_terms:firm_terms_insert_only", "firm_terms:firm_terms_no_truncate",
    "invoices:invoices_guard", "invoices:invoices_no_truncate", "terms_acceptances:terms_acceptances_insert_only", "terms_acceptances:terms_acceptances_no_truncate",
  ]);
});
