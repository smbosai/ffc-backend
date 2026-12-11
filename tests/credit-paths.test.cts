// Every way a lead is taken from a firm goes through withdraw(), so the credit rules see each one. One test per path.
import assert from "node:assert/strict";
import { test } from "node:test";
import { PATCH as staffPatch } from "../src/app/api/v1/leads/[id]/route";
import { POST as licences } from "../src/app/api/v1/attorneys/[id]/licences/route";
import { charges, chargeLeadFee } from "../src/lib/billing/ledger";
import { deleteOnRequest } from "../src/lib/deletion";
import { saveLicence } from "../src/lib/licences";
import { recordOutcome } from "../src/lib/outcomes";
import { referralState } from "../src/lib/practice/referral-state";
import { chatTurn } from "../src/lib/qualifier/chat-session";
import { store } from "../src/lib/store";
import type { Referral } from "../src/lib/types";
import { parseIntake } from "../src/lib/validate";
import { acceptTerms } from "./terms-helper";

let n = 0;
async function sent(opened: boolean) {
  n++;
  const firm = acceptTerms(await store.createAttorney({ firm: `FAKE Credit Firm ${n}`, contactName: "", phone: "", email: "", states: ["SC"], cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "" }, "t"));
  saveLicence(firm.id, { state: "SC", holder: "FAKE", number: "FAKE-1", verifiedOn: "2026-01-01", via: "test", by: "t" });
  const p = parseIntake({ name: `FAKE Credit Person ${n}`, phone: `555018${1000 + n}`, consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", source: { state: "SC", practice: "car-accidents", lang: "en" } });
  assert.ok(p.ok);
  const key = crypto.randomUUID();
  const lead = await store.create(p.value, "website", { ip: "", userAgent: "", key });
  await chatTurn(key, "en", {}); // a chat can only be opened before the lead is sent
  await store.setStatus(lead.id, "qualified", "t");
  const ref = (await store.refer(lead.id, firm.id, "t", { fields: null, method: "portal", note: "" })) as Referral;
  assert.equal(typeof ref, "object", String(ref));
  if (opened) {
    referralState(ref.id).acknowledgedAt = new Date().toISOString();
    await store.setReferralOutcome(ref.id, "accepted", "t");
    await chargeLeadFee(ref, "t");
  }
  return { lead: lead.id, key, firm: firm.id, ref: ref.id };
}
const owed = (s: { firm: string; ref: string }) => charges(s.firm).filter((c) => c.referralId === s.ref).map((c) => c.type).sort();
const revoked = (s: { ref: string }) => Boolean(referralState(s.ref).revokedAt);
const CREDITED = ["credit", "lead_fee"];
const post = (body: object, method = "POST") => new Request("http://x/", { method, headers: { authorization: "Bearer dev-token" }, body: JSON.stringify(body) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) }) as never;

test("status move out of Sent: taken back and credited", async () => {
  const s = await sent(true);
  assert.equal((await staffPatch(post({ status: "closed_lost", reason: "client_has_lawyer" }, "PATCH"), ctx(s.lead))).status, 200);
  assert.deepEqual([revoked(s), owed(s)], [true, CREDITED]);
});

test("staff one tap 'asked to stop', take it back: credited", async () => {
  const s = await sent(true);
  assert.equal(await recordOutcome(s.lead, "asked_to_stop", "staff-1", true), "ok");
  assert.deepEqual([revoked(s), owed(s)], [true, CREDITED]);
});

test("license suspended: taken back and credited", async () => {
  const s = await sent(true);
  assert.equal((await licences(post({ revoke: { state: "SC", reason: "suspended" } }), ctx(s.firm))).status, 200);
  assert.deepEqual([revoked(s), owed(s)], [true, CREDITED]);
});

test("chat 'stop': an unopened referral is taken back with nothing owed; an opened one stays with its fee", async () => {
  for (const opened of [false, true]) {
    const s = await sent(opened);
    await chatTurn(s.key, "en", { text: "stop contacting me" });
    assert.deepEqual([revoked(s), owed(s)], opened ? [false, ["lead_fee"]] : [true, []]);
  }
});

test("deletion request: an unopened referral is taken back with nothing owed; an opened one stays with its fee", async () => {
  for (const opened of [false, true]) {
    const s = await sent(opened);
    await deleteOnRequest(s.lead, "admin-1", { requestedBy: "person", channel: "phone", verification: "called_back", note: "", neverContact: false });
    assert.deepEqual([revoked(s), owed(s)], opened ? [false, ["lead_fee"]] : [true, []]);
  }
});
