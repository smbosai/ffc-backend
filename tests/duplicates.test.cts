// One person, one case: linking at intake, one referral, one fee, staff merge and unmerge.
import { acceptTerms } from "./terms-helper";
import { test } from "node:test";
import assert from "node:assert/strict";
delete process.env.FFC_LEADS_DATABASE_URL;
import { store, DUPLICATE_DAYS } from "../src/lib/store";
import { charges, chargeLeadFee } from "../src/lib/billing/ledger";
import { addTerms, termsText, textHash, termsVersion, type TermsInput } from "../src/lib/billing/terms";
import { ALWAYS_CREDITED } from "../src/lib/billing/reasons";
import { setProfile, withdraw, processLead } from "../src/lib/routing/router";
import { parseIntake } from "../src/lib/validate";
import { callbackOrder } from "../src/lib/value/lead-score";
import { GET, POST } from "../src/app/api/v1/leads/[id]/duplicates/route";
import type { Lead, Referral } from "../src/lib/types";

async function intake(phone: string, email = "", channel: Lead["source"]["channel"] = "website", o: Record<string, unknown> = {}) {
  const p = parseIntake({ name: "FAKE Twice Person", phone, email, consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", injured: "yes", treatment: "yes", represented: "no", fault: "no", date: new Date().toISOString().slice(0, 10), source: { practice: "car-accidents", state: "SC", lang: "en" }, ...o });
  assert.ok(p.ok);
  return store.create(p.value, channel, { ip: "", userAgent: "" });
}
const newFirm = async (over: Parameters<typeof acceptTerms>[1] = {}) => acceptTerms(await store.createAttorney({ firm: "FAKE Dup Firm", contactName: "", phone: "", email: "", states: ["SC"], cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "" }, "t"), over);
// Verified and with room, so the router may pick it.
const firm = async (over: Parameters<typeof acceptTerms>[1] = {}) => { const f = await newFirm(over); setProfile(f.id, { capacity: 50, licenseVerified: true }); return f; };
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
  assert.equal((await store.referrals(b.id)).length, 0);
  assert.equal(await store.refer(b.id, second.id, "t", { fields: null, method: "portal", note: "" }), "duplicate", "said even while it is still New");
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

const named = (phone: string, name: string, o: Record<string, unknown> = {}) => intake(phone, "", "website", { name, ...o });

test("another name on the same phone is a related lead: its own case, sent to the same firm first", async () => {
  const sameName = await named("(864) 555-0250", "José Pérez");
  assert.equal((await named("(864) 555-0250", "jose perez garcia")).duplicateOf, sameName.id, "accents, case and a second surname");

  const other = await firm(), theirs = await firm();
  const a = await named("(864) 555-0251", "Ana Ruiz");
  assert.equal(typeof (await send(a, theirs.id)), "object");
  const b = await named("(864) 555-0251", "Luis Ruiz");
  assert.deepEqual([b.duplicateOf, b.relatedTo], [undefined, a.id]);
  assert.deepEqual((await store.relatedLeads(a.id)).map((l) => l.id), [b.id]);
  assert.deepEqual((await store.relatedLeads(b.id)).map((l) => l.id), [a.id]);
  const routed = (await processLead(b.id))!;
  assert.equal(routed.attorneyId, theirs.id, `not ${other.id}`);
});

test("a second request fills the first one's empty answers while no firm has it, then it is routed; the second never is", async () => {
  await firm();
  const a = await named("(864) 555-0260", "Eva Sol", { injured: "", represented: "", fault: "", date: "" });
  assert.notEqual((await processLead(a.id))!.queue, "");
  const b = await named("(864) 555-0260", "Eva Sol", { injured: "yes", represented: "no", fault: "no", desc: "FAKE free text", where: "1 Fake Street", email: "eva@example.com" });
  assert.equal((await processLead(b.id))!.queue, "duplicate");
  const after = (await store.get(a.id))!;
  assert.deepEqual([after.injured, after.represented, after.status], ["yes", "no", "sent_to_attorney"]);
  assert.equal((await store.referrals(b.id)).length, 0);
  assert.deepEqual([after.description, after.where, after.email], ["", "", ""], "no free text or contact details copied");
  const ref = `D-${b.id.slice(0, 8).toUpperCase()}`;
  assert.deepEqual([after.filledFrom!.injured.ref, after.filledFrom!.represented.ref, "description" in after.filledFrom!], [ref, ref, false]);
  assert.ok((await store.audit(a.id)).some((e) => e.action === "lead.updated" && e.detail?.from === b.id && e.detail?.ref === ref));
  await store.updateQualifier(a.id, { injured: "no" }, "staff-1");
  assert.equal(after.filledFrom!.injured, undefined);

  const c = await named("(864) 555-0261", "Ivo Mar", { injured: "no", represented: "no", fault: "" });
  const d = await named("(864) 555-0261", "Ivo Mar", { injured: "yes", represented: "yes" });
  await processLead(d.id);
  assert.deepEqual([(await store.get(c.id))!.injured, (await store.get(c.id))!.represented], ["no", "no"], "nothing already answered changes");
  assert.match((await store.notes(c.id)).at(-1)!.body, /^URGENT/);
  const e = await named("(864) 555-0262", "Uma Lis", { injured: "", represented: "" });
  await processLead((await named("(864) 555-0262", "Uma Lis", { desc: "my son is 12 years old and was hurt" })).id);
  assert.equal((await store.get(e.id))!.injured, "");
  assert.match((await store.notes(e.id)).at(-1)!.body, /minor or another person/);
});

test("a possible-spam lead never heads a case", async () => {
  const junk = await named("(864) 555-0270", "Pia Roca", { spamSuspect: "honeypot" });
  junk.spamSuspect = "honeypot" as Lead["spamSuspect"];
  const real = await named("(864) 555-0270", "Pia Roca");
  assert.deepEqual([(await store.get(real.id))!.duplicateOf, (await store.get(junk.id))!.duplicateOf], [undefined, real.id]);
});

const ctx = (id: string) => ({ params: Promise.resolve({ id }) }) as never;
const req = (body?: unknown, token = "dev-token") => new Request("http://x/", { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
const unmerge = (id: string) => POST(req({ action: "unmerge", reason: "different_person" }), ctx(id));
const merge = (id: string, otherId: string) => POST(req({ action: "merge", otherId, reason: "confirmed_by_phone" }), ctx(id));
const error = async (r: Response) => [r.status, (await r.json()).error];

test("merge and unmerge: signed in as admin, with a reason, audited", async () => {
  const a = await intake("(864) 555-0240"), b = await intake("(864) 555-0240"), c = await intake("(864) 555-0240");
  assert.equal((await GET(req(undefined, "nope"), ctx(a.id))).status, 401);
  assert.equal((await POST(req({ action: "unmerge", reason: "wrong_match" }, "nope"), ctx(a.id))).status, 401);
  assert.deepEqual(await error(await POST(req({ action: "unmerge" }), ctx(a.id))), [422, "reason_required"]);
  assert.deepEqual(await error(await POST(req({ action: "merge", otherId: b.id, reason: "call 864-555-0240" }), ctx(a.id))), [422, "reason_required"]);

  assert.equal((await unmerge(a.id)).status, 200); // the first one leaves
  assert.deepEqual((await store.caseOf(b.id)).map((l) => l.id), [b.id, c.id]);
  assert.equal((await store.get(c.id))!.duplicateOf, b.id);
  const seen = await (await GET(req(), ctx(a.id))).json();
  assert.deepEqual([seen.linked.length, seen.candidates.length], [0, 2]);
  assert.equal((await merge(a.id, c.id)).status, 200);
  assert.deepEqual((await store.caseOf(c.id)).map((l) => l.id), [a.id, b.id, c.id]);
  assert.deepEqual(await error(await merge(a.id, b.id)), [409, "nothing_to_change"]);
  assert.equal((await POST(req({ action: "delete" }), ctx(a.id))).status, 422);
  const log = await store.audit(a.id);
  assert.ok(log.some((e) => e.action === "lead.unmerged" && e.detail?.reason === "different_person"));
  assert.ok(log.some((e) => e.action === "lead.merged" && e.detail?.reason === "confirmed_by_phone"));
});

test("merge is only for one person, and never joins two live referrals", async () => {
  const x = await named("(864) 555-0280", "Ana Ruiz"), y = await named("(864) 555-0280", "Luis Ruiz"), z = await intake("(864) 555-0281");
  assert.deepEqual(await error(await merge(x.id, y.id)), [409, "not_same_person"]);
  assert.deepEqual(await error(await merge(x.id, z.id)), [409, "not_same_person"]);

  const f = await firm(), g = await firm();
  const a = await intake("(864) 555-0282");
  assert.equal((await unmerge(a.id)).status, 409);
  const b = await intake("(864) 555-0282");
  assert.equal((await unmerge(b.id)).status, 200);
  const one = (await send(a, f.id)) as Referral, two = (await send(b, g.id)) as Referral;
  assert.deepEqual([typeof one, typeof two], ["object", "object"]);
  assert.deepEqual(await error(await merge(a.id, b.id)), [409, "both_referred"]);
  await withdraw(b.id, "t", { reason: "mistake" });
  await chargeLeadFee(one, "t");
  assert.equal((await merge(a.id, b.id)).status, 200);
  await chargeLeadFee(one, "t");
  assert.deepEqual([charges(f.id).length, charges(g.id).length], [1, 0], "the live referral and its one fee stay");
});

test("a related pair: an admin may say it is one person; a fee billed twice to a firm is credited as a duplicate", async () => {
  // The double-bill credit does not depend on the firm's own credit list ("duplicate" is left off here).
  const f = await firm({ creditReasons: [] }), g = await firm();
  const a = await named("(864) 555-0290", "William Ford"), b = await named("(864) 555-0290", "Bill Ford");
  assert.equal(b.relatedTo, a.id);
  const one = (await send(a, f.id)) as Referral, two = (await send(b, f.id)) as Referral;
  await chargeLeadFee(one, "t");
  await chargeLeadFee(two, "t");
  assert.equal(charges(f.id).length, 2, "two people as far as we knew");
  const same = (reason: string) => POST(req({ action: "merge", otherId: b.id, reason, nameDiffers: true }), ctx(a.id));
  assert.deepEqual(await error(await merge(a.id, b.id)), [409, "not_same_person"]);
  assert.deepEqual(await error(await same("")), [422, "reason_required"]);
  assert.deepEqual(await error(await same("nickname_or_typo")), [409, "both_referred"]);
  await withdraw(b.id, "t", { reason: "mistake" });
  assert.equal((await same("nickname_or_typo")).status, 200);
  assert.deepEqual(charges(f.id).map((c) => [c.type, c.referralId === one.id]).sort(), [["credit", false], ["lead_fee", false], ["lead_fee", true]]);
  assert.deepEqual([(await store.get(b.id))!.duplicateOf, (await store.get(b.id))!.relatedTo], [a.id, undefined]);
  assert.equal(charges(f.id).find((c) => c.type === "credit")!.policy, undefined, "this version names the reason");
  assert.ok((await store.audit(a.id)).some((e) => e.action === "lead.merged" && e.detail?.nameDiffers === "yes" && e.detail?.reason === "nickname_or_typo"));
  assert.equal(await send(b, g.id), "duplicate");
  const c = await intake("(864) 555-0291");
  assert.deepEqual(await error(await POST(req({ action: "merge", otherId: c.id, reason: "nickname_or_typo", nameDiffers: true }), ctx(a.id))), [409, "not_same_person"]);
});

// Text and hash captured from main before duplicate_person existed. A published version must keep rendering exactly this.
const OLD: TermsInput & { version: number } = { version: 1, effectiveOn: "2026-01-01", leadFeeCents: 10000, signedFeeCents: 0, monthlyFeeCents: 0, monthlyStart: "", monthlyEnd: "", billingDay: 1, dueDays: 15, prorate: true, creditReasons: ["duplicate"], overrides: [], notes: "" };

test("an old terms version keeps its exact text and hash; a newer policy credit still applies and says so", async () => {
  assert.match(termsText(OLD), /if the reason is: duplicate, client has lawyer, do not contact\. Otherwise/);
  assert.equal(textHash(OLD), "98d416303b7e9812d680bbca56fdc0a09dc5af9fe6192e7e91ff006151b03057");

  const f = await firm({ creditReasons: [] });
  const published = termsVersion(f.id, 1)!;
  assert.deepEqual(published.alwaysCredited, [...ALWAYS_CREDITED]);
  assert.match(termsText(published), /duplicate person/);
  published.alwaysCredited = ["client_has_lawyer", "do_not_contact"]; // as if published before the new reason
  const a = await named("(864) 555-0295", "Nora Vale"), b = await named("(864) 555-0295", "Nora Vale");
  await send(a, f.id);
  const one = (await store.referrals(a.id))[0];
  await chargeLeadFee(one, "t");
  await unmerge(b.id);
  const two = (await send(b, f.id)) as Referral;
  await chargeLeadFee(two, "t");
  await withdraw(b.id, "t", { reason: "mistake" });
  assert.equal((await merge(a.id, b.id)).status, 200);
  const credit = charges(f.id).find((c) => c.type === "credit")!;
  assert.deepEqual([credit.referralId, credit.amountCents, credit.policy], [two.id, -10000, "duplicate person"]);
  assert.doesNotMatch(termsText(published), /duplicate person/);
  assert.deepEqual(addTerms(f.id, { ...published }, "t").alwaysCredited, [...ALWAYS_CREDITED], "a new version takes today's list");
});
