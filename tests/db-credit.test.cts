// With a database, a status move takes the lead back inside one transaction; it must still reach the credit rules. The
// ledger is not in the database yet, so this runs the database store with the in-memory ledger.
import assert from "node:assert/strict";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { useTestDb } from "../src/db";
import * as schema from "../src/db/schema";
import { DbStore } from "../src/lib/store-db";
import { testDb } from "./pg-helper";

process.env.FFC_IP_HASH_SALT ||= "test-salt-not-a-secret";

test("database path: status move -> withdraw -> credit", async () => {
  const { db } = await testDb();
  useTestDb(db);
  const store = new DbStore();
  (globalThis as { __ffcStore?: unknown }).__ffcStore = store;
  const { withdraw } = await import("../src/lib/routing/router");
  const { charges, chargeLeadFee } = await import("../src/lib/billing/ledger");
  const { addAcceptance, addTerms, parseTerms, pinTerms, textHash } = await import("../src/lib/billing/terms");
  const { parseIntake } = await import("../src/lib/validate");

  const [firm] = await db.insert(schema.attorneys).values({ firm: "FAKE Db Credit", states: ["SC"], languages: ["en"] }).returning();
  const terms = addTerms(firm.id, parseTerms({ effectiveOn: new Date().toISOString().slice(0, 10), leadFeeCents: 10000 }, firm.id) as never, "t");
  addAcceptance({ attorneyId: firm.id, version: terms.version, memberId: "t", ip: "", userAgent: "t", textHash: textHash(terms) });
  const p = parseIntake({ name: "FAKE Db Credit Person", phone: "5550181999", consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", source: { state: "SC", lang: "en" } });
  assert.ok(p.ok);
  const lead = await store.create(p.value, "website", { ip: "", userAgent: "" });
  await db.update(schema.leads).set({ status: "sent_to_attorney" }).where(eq(schema.leads.id, lead.id));
  const [row] = await db.insert(schema.referrals).values({ leadId: lead.id, attorneyId: firm.id, sentBy: "t", sharedFields: [], snapshot: {} }).returning();
  const ref = (await store.referral(row.id))!;
  pinTerms(ref.id, firm.id);
  await chargeLeadFee(ref, "t");
  assert.equal(charges(firm.id).length, 1);

  const move = { from: "sent_to_attorney", to: "closed_lost" } as const;
  assert.equal(await withdraw(lead.id, "admin", { ...move, reason: "client_has_lawyer" }, { move }), 1);
  assert.deepEqual(charges(firm.id).map((c) => c.type).sort(), ["credit", "lead_fee"]);
  assert.ok((await store.referralTrail(lead.id)).get(ref.id)!.revokedAt);
  assert.equal(await withdraw(lead.id, "admin", { ...move, reason: "client_has_lawyer" }, { move }), "conflict");
  useTestDb(null);
});
