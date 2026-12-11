// DB slice 2 on a real Postgres (PGlite): terms, sending, acknowledging, taking back, duplicate cases.
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { useTestDb } from "../src/db";
import * as schema from "../src/db/schema";
import type { Db } from "../src/lib/repo/firm";
import { termsRepo } from "../src/lib/repo/terms";
import { testDb } from "./pg-helper";

process.env.FFC_IP_HASH_SALT ||= "test-salt-not-a-secret";
let env: Awaited<ReturnType<typeof testDb>>;
before(async () => { env = await testDb(); useTestDb(env.db); });
const db = () => env.db as unknown as Db;
const newFirm = async (firm: string) => (await env.db.insert(schema.attorneys).values({ firm, states: ["FL"], languages: ["en"] }).returning())[0].id;
const today = () => new Date().toISOString().slice(0, 10);
const WHO = { memberId: "owner-1", ip: "203.0.113.5", userAgent: "test" };

test("terms: numbered per firm, accepted word for word, and neither can be changed or removed", async () => {
  const a = termsRepo(db(), await newFirm("FAKE Terms A")), b = termsRepo(db(), await newFirm("FAKE Terms B"));
  assert.equal(await a.acceptedVersion(), null); // no terms = no leads
  assert.equal(await a.publish({ effectiveOn: today(), leadFeeCents: 10000, signedFeeCents: 5 }, "admin"), "signed_fee_off");
  assert.equal(await a.publish({ effectiveOn: "2020-01-01", leadFeeCents: 10000 }, "admin"), "effective_date");
  assert.equal(await a.publish({ effectiveOn: today(), leadFeeCents: 10000 }, "admin"), 1);
  const [v1] = await a.history();
  assert.match(v1.renderedText, /Terms version 1[\s\S]*\$100\.00/);
  assert.equal(await a.acceptedVersion(), null);
  assert.equal(await a.accept(1, "someone-elses-hash", WHO), "changed");
  assert.equal(await b.accept(1, v1.textHash, WHO), "not_found"); // another firm has no such version
  assert.equal(await a.accept(1, v1.textHash, WHO), "ok");
  assert.equal(await a.accept(1, v1.textHash, WHO), "already");
  assert.equal(await a.acceptedVersion(), 1);
  assert.deepEqual([await b.history(), await b.acceptance(1)], [[], null]);
  // A second version in force today needs a reason, and stops the leads until accepted.
  assert.equal(await a.publish({ effectiveOn: today(), leadFeeCents: 20000 }, "admin"), "notice_required");
  assert.equal(await a.publish({ effectiveOn: today(), leadFeeCents: 20000, noticeReason: "agreed by phone" }, "admin"), 2);
  assert.equal(await a.acceptedVersion(), null);
  for (const sql of ["update firm_terms set text_hash = 'x'", "delete from firm_terms", "update terms_acceptances set ip = 'x'", "delete from terms_acceptances", "truncate terms_acceptances"])
    await assert.rejects(env.pg.exec(sql), /insert-only/, sql);
});
