// One person, one case: linking at intake, one referral, one fee, staff merge and unmerge.
import { acceptTerms } from "./terms-helper";
import { test } from "node:test";
import assert from "node:assert/strict";
delete process.env.FFC_LEADS_DATABASE_URL;
import { store, DUPLICATE_DAYS } from "../src/lib/store";
import { charges, chargeLeadFee } from "../src/lib/billing/ledger";
import { withdraw, processLead } from "../src/lib/routing/router";
import { parseIntake } from "../src/lib/validate";
import { callbackOrder } from "../src/lib/value/lead-score";
import { GET, POST } from "../src/app/api/v1/leads/[id]/duplicates/route";
import type { Lead, Referral } from "../src/lib/types";

async function intake(phone: string, email = "", channel: Lead["source"]["channel"] = "website") {
  const p = parseIntake({ name: "FAKE Twice Person", phone, email, consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", injured: "yes", treatment: "yes", represented: "no", fault: "no", date: new Date().toISOString().slice(0, 10), source: { practice: "car-accidents", state: "SC", lang: "en" } });
  assert.ok(p.ok);
  return store.create(p.value, channel, { ip: "", userAgent: "" });
}
const firm = async () => acceptTerms(await store.createAttorney({ firm: "FAKE Dup Firm", contactName: "", phone: "", email: "", states: ["SC"], cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "" }, "t"));
async function send(l: Lead, firmId: string) {
  await store.setStatus(l.id, "qualified", "t");
  return store.refer(l.id, firmId, "t", { fields: null, method: "portal", note: "" });
}

test("same phone or email within 30 days links to the first lead, from any channel", async (t) => {
  const a = await intake("(864) 555-0200", "one@example.com");
  const b = await intake("+1 864 555 0200", "", "phone" as Lead["source"]["channel"]);
  const c = await intake("(864) 555-0201", "ONE@example.com");
  const other = await intake("(864) 555-0202", "two@example.com");
  assert.deepEqual([a.duplicateOf, b.duplicateOf, c.duplicateOf, other.duplicateOf], [undefined, a.id, a.id, undefined]);
  assert.deepEqual((await store.caseOf(c.id)).map((l) => l.id), [a.id, b.id, c.id]);
  assert.ok((await store.audit(b.id)).some((e) => e.action === "lead.duplicate_linked" && e.detail?.matched === "phone"));
  assert.equal(callbackOrder([a, b, c, other]).length, 2, "one call per case");
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + (DUPLICATE_DAYS + 1) * 86_400_000 });
  assert.equal((await intake("(864) 555-0200")).duplicateOf, undefined);
});

test("one case goes to one firm and the router holds the second request", async () => {
  const first = await firm(), second = await firm();
  const a = await intake("(864) 555-0210");
  const ref = (await send(a, first.id)) as Referral;
  assert.equal(typeof ref, "object");
  const b = await intake("(864) 555-0210");
  assert.equal((await processLead(b.id))!.queue, "duplicate");
  assert.equal(await send(b, second.id), "duplicate");
  assert.equal(await send(b, first.id), "duplicate");
  await withdraw(a.id, "t", { reason: "no_contact" });
  assert.equal(typeof (await send(b, second.id)), "object", "once nobody holds the case it can be sent");
  assert.equal(await send(a, first.id), "duplicate", "and then the first lead is the one held");
});

test("an acknowledged case is never charged twice to the same firm", async () => {
  const f = await firm();
  const a = await intake("(864) 555-0220");
  const one = (await send(a, f.id)) as Referral;
  await chargeLeadFee(one, "t");
  await withdraw(a.id, "t", { reason: "no_contact" }); // not a credit reason: the fee stands
  const b = await intake("(864) 555-0220");
  const two = (await send(b, f.id)) as Referral;
  await chargeLeadFee(two, "t");
  assert.deepEqual(charges(f.id).map((c) => c.type), ["lead_fee"]);
});

test("a note reaches the held lead when the same person writes again", async () => {
  const f = await firm();
  const a = await intake("(864) 555-0230");
  const ref = (await send(a, f.id)) as Referral;
  const { referralState } = await import("../src/lib/practice/referral-state");
  referralState(ref.id).acknowledgedAt = new Date().toISOString();
  await intake("(864) 555-0230");
  assert.match((await store.notes(a.id)).at(-1)!.body, /not sent or billed again/);
});

test("staff unmerge and merge, audited, staff only", async () => {
  const a = await intake("(864) 555-0240"), b = await intake("(864) 555-0240"), c = await intake("(864) 555-0240");
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) }) as never;
  const req = (body?: unknown, token = "dev-token") => new Request("http://x/", { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  assert.equal((await GET(req(undefined, "nope"), ctx(a.id))).status, 401);
  assert.equal((await POST(req({ action: "unmerge" }, "nope"), ctx(a.id))).status, 401);

  assert.equal((await POST(req({ action: "unmerge" }), ctx(a.id))).status, 200); // the first one leaves
  assert.deepEqual((await store.caseOf(b.id)).map((l) => l.id), [b.id, c.id]);
  assert.equal((await store.get(c.id))!.duplicateOf, b.id);
  const seen = await (await GET(req(), ctx(a.id))).json();
  assert.deepEqual([seen.linked.length, seen.candidates.length], [0, 2]);
  assert.equal((await POST(req({ action: "merge", otherId: c.id }), ctx(a.id))).status, 200);
  assert.deepEqual((await store.caseOf(c.id)).map((l) => l.id), [a.id, b.id, c.id]);
  assert.equal((await POST(req({ action: "merge", otherId: b.id }), ctx(a.id))).status, 409);
  assert.equal((await POST(req({ action: "delete" }), ctx(a.id))).status, 422);
  const log = (await store.audit(a.id)).map((e) => e.action);
  assert.ok(log.includes("lead.unmerged") && log.includes("lead.merged"));
});
