// Firm terms and charges: no charge without an acknowledge, one per acknowledge, price pinned at send, each firm sees
// only its own, and the signed-case fee cannot exist outside sample mode.
import { DECLINE_AFTER_ACK } from "../src/lib/messaging/outcomes";
import { referralState } from "../src/lib/practice/referral-state";
import { firmSignIn } from "./practice-helper";
import { acceptTerms } from "./terms-helper";
import { test } from "node:test";
import assert from "node:assert/strict";
delete process.env.FFC_LEADS_DATABASE_URL;
import { store } from "../src/lib/store";
import { charges } from "../src/lib/billing/ledger";
import { addTerms, BILLING_DEFAULTS, feeFor, parseTerms, signedFeeOn, termsOk, termsVersion } from "../src/lib/billing/terms";
import { createFirstOwner, practiceBilling, requirePractice } from "../src/lib/practice/store";
import { withdraw } from "../src/lib/routing/router";
import { POST as confirm } from "../src/app/api/v1/leads/[id]/referrals/[referralId]/confirm/route";
import { GET as myLead } from "../src/app/api/v1/practice/referrals/[id]/route";
import { upcomingTerms } from "../src/lib/billing/terms";
import { POST as join } from "../src/app/api/v1/practice/invites/accept/route";
import { GET as billing, POST as acceptBilling } from "../src/app/api/v1/practice/billing/route";
import { POST as act } from "../src/app/api/v1/practice/referrals/[id]/route";
import { POST as invite } from "../src/app/api/v1/practice/members/route";
import { PATCH as staffPatch } from "../src/app/api/v1/leads/[id]/route";
import { GET as terms, POST as publish } from "../src/app/api/v1/attorneys/[id]/terms/route";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) }) as never;
const req = (token: string, method = "GET", body?: unknown) => new Request("http://x/", { method, headers: { authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
const today = () => new Date().toISOString().slice(0, 10);
const PASSWORD = "sample-password-1";

async function firm(name: string) {
  const a = acceptTerms(await store.createAttorney({ firm: name, contactName: "", phone: "", email: "", states: ["SC"], cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "" }, "t"));
  const email = `${name.replace(/\W/g, "").toLowerCase()}@example.com`;
  const invited = await createFirstOwner(a.id, email, "FAKE Owner", "staff-1");
  await join(req("", "POST", { token: invited, password: PASSWORD }));
  const token = (await firmSignIn(email, PASSWORD))!.token;
  return { id: a.id, token };
}
// Each fake person gets their own number and email: the same ones would link them into one case.
let people = 0;
async function send(firmId: string) {
  people++;
  const l = await store.create({ name: "FAKE Money Person", phone: `555017${1000 + people}`, email: `payer${people}@example.com`, bestTime: "", accidentType: "Car Accidents", date: today(), where: "", description: "", policeReport: "", injured: "yes", treatment: "", fault: "no", represented: "no", consentVersion: "2026-12-v1", consentText: "FAKE", source: { url: "", state: "SC", city: "", practice: "car-accidents", lang: "en", utm: {} } }, "website", { ip: "", userAgent: "" });
  await store.setStatus(l.id, "qualified", "t");
  const r = await store.refer(l.id, firmId, "t", { fields: null, method: "portal", note: "" });
  assert.equal(typeof r, "object", String(r));
  return { lead: l, ref: (r as { id: string }).id };
}
const ack = (token: string, ref: string) => act(req(token, "POST", { action: "acknowledge" }), ctx(ref));
const move = (leadId: string, status: string, reason?: string) => staffPatch(req("dev-token", "PATCH", { status, reason }), ctx(leadId));
const owed = (firmId: string, ref?: string) => charges(firmId).filter((c) => !ref || c.referralId === ref).map((c) => [c.type, c.amountCents, c.status]);

test("a lead fee only on acknowledge, once, at the price pinned when sent", async () => {
  const f = await firm("FAKE Money One");
  const never = await send(f.id);
  assert.equal((await move(never.lead.id, "closed_lost", "no_contact")).status, 200); // withdrawn before acknowledge
  assert.deepEqual(owed(f.id), []);

  const s = await send(f.id);
  addTerms(f.id, { ...termsVersion(f.id, 1)!, effectiveOn: today(), leadFeeCents: 99900 }, "t"); // new price after sending
  await ack(f.token, s.ref); await ack(f.token, s.ref);
  assert.deepEqual(owed(f.id), [["lead_fee", 10000, "accrued"]]);
  assert.equal(charges(f.id)[0].termsVersion, 1);
  const declined = await act(req(f.token, "POST", { action: "decline" }), ctx(s.ref));
  assert.deepEqual([declined.status, (await declined.json()).error], [409, "already_acknowledged"]);
});

test("accepted with no fee charged: declining is refused, says why, and the firm keeps the lead", async () => {
  const f = await firm("FAKE Money Free");
  const s = await send(f.id);
  referralState(s.ref).acknowledgedAt = new Date().toISOString(); // accepted, and nothing charged
  assert.deepEqual(owed(f.id), []);
  const res = await act(req(f.token, "POST", { action: "decline" }), ctx(s.ref));
  const body = await res.json();
  assert.deepEqual([res.status, body.error, body.message], [409, "already_acknowledged", DECLINE_AFTER_ACK]);
  assert.equal(referralState(s.ref).revokedAt, null);
  assert.ok(!(await store.audit(s.lead.id)).some((e) => e.action === "practice.declined"));
});

test("no accepted terms in force = no leads; the owner accepts exactly what they saw; staff and other firms cannot", async () => {
  const f = await firm("FAKE Money Two"), other = await firm("FAKE Money Other");
  addTerms(f.id, { ...termsVersion(f.id, 1)!, effectiveOn: today(), leadFeeCents: 12000 }, "t");
  assert.equal(termsOk(f.id), false);
  await assert.rejects(send(f.id), /no_terms/);
  const view = await (await billing(req(f.token))).json();
  const v2 = view.versions.find((v: { version: number }) => v.version === 2);
  assert.match(v2.text, /\$120\.00/);
  assert.equal((await acceptBilling(req(f.token, "POST", { version: 2, hash: "0".repeat(64) }))).status, 409);
  assert.equal((await acceptBilling(req(other.token, "POST", { version: 2, hash: v2.hash }))).status, 404); // their firm has no version 2
  assert.equal(termsOk(f.id), false);
  assert.equal((await acceptBilling(req(f.token, "POST", { version: 2, hash: v2.hash }))).status, 200);
  assert.equal(termsOk(f.id), true);

  const t = (await (await invite(req(f.token, "POST", { email: "intake-money@example.com", name: "FAKE Intake", role: "staff" }))).json()).token;
  await join(req("", "POST", { token: t, password: PASSWORD }));
  const intake = (await firmSignIn("intake-money@example.com", PASSWORD))!.token;
  assert.equal((await billing(req(intake))).status, 403);
  assert.equal((await billing(req("dev-token"))).status, 401);
});

test("each firm sees only its own charges, with no personal details or lead ids", async () => {
  const a = await firm("FAKE Money A"), b = await firm("FAKE Money B");
  const sa = await send(a.id), sb = await send(b.id);
  await ack(a.token, sa.ref); await ack(b.token, sb.ref);
  const seen = await (await billing(req(a.token))).json();
  assert.equal(seen.ledger.length, 1);
  const text = JSON.stringify(seen);
  for (const secret of ["Money Person", "555017", "payer", sa.lead.id, sb.lead.id, sa.ref, b.id]) assert.equal(text.includes(secret), false, secret);
  const actor = (await requirePractice(req(b.token)))!;
  assert.notEqual(practiceBilling(actor).view().ledger[0].ref, seen.ledger[0].ref);
});

test("withdrawn after acknowledge: billable, unless the reason is our error", async () => {
  const f = await firm("FAKE Money Withdraw");
  const kept = await send(f.id), ours = await send(f.id);
  await ack(f.token, kept.ref); await ack(f.token, ours.ref);
  await move(kept.lead.id, "closed_lost", "changed_mind");
  await move(ours.lead.id, "closed_lost", "duplicate");
  assert.deepEqual(owed(f.id, kept.ref), [["lead_fee", 10000, "accrued"]]);
  assert.deepEqual(owed(f.id, ours.ref).sort(), [["credit", -10000, "accrued"], ["lead_fee", 10000, "accrued"]]);
});

test("Signed creates exactly one signed-case fee; undoing it voids it", async () => {
  const f = await firm("FAKE Money Signed");
  const s = await send(f.id);
  await ack(f.token, s.ref);
  const signed = () => owed(f.id, s.ref).filter(([type]) => type === "signed_fee");
  await move(s.lead.id, "signed"); await move(s.lead.id, "signed");
  assert.deepEqual(signed(), [["signed_fee", 50000, "accrued"]]);
  await move(s.lead.id, "sent_to_attorney");
  assert.deepEqual(signed(), [["signed_fee", 50000, "void"]]);
  await move(s.lead.id, "signed");
  assert.deepEqual(signed(), [["signed_fee", 50000, "accrued"]]);
});

test("only an admin publishes terms; they are validated, never backdated; overrides pick the price", async () => {
  const f = await firm("FAKE Money Admin");
  const body = { effectiveOn: today(), leadFeeCents: 100, overrides: [{ state: "SC", leadFeeCents: 200 }, { state: "SC", practice: "car-accidents", leadFeeCents: 300 }] };
  assert.equal((await publish(req("dev-agent-token", "POST", body), ctx(f.id))).status, 403);
  assert.equal((await terms(req("dev-agent-token"), ctx(f.id))).status, 403);
  assert.equal((await publish(req(f.token, "POST", body), ctx(f.id))).status, 401);
  for (const bad of [{ ...body, effectiveOn: "2020-01-01" }, { ...body, leadFeeCents: -1 }, { ...body, leadFeeCents: 1.5 }, { ...body, billingDay: 31 }, { ...body, overrides: [{ state: "NY", leadFeeCents: 1 }] }])
    assert.equal((await publish(req("dev-token", "POST", bad), ctx(f.id))).status, 422);
  const short = await publish(req("dev-token", "POST", body), ctx(f.id));
  assert.deepEqual([short.status, (await short.json()).error], [422, "notice_required"]);
  assert.equal((await publish(req("dev-token", "POST", { ...body, noticeReason: "FAKE agreed on a call" }), ctx(f.id))).status, 201);
  const audit = (await store.audit(null as never)).find((e) => e.action === "billing.terms_published" && e.detail.attorneyId === f.id)!;
  assert.equal(audit.detail.shortNoticeReason, "FAKE agreed on a call");
  const t = termsVersion(f.id, 2)!;
  assert.deepEqual([feeFor(t, "leadFeeCents", "SC", "car-accidents"), feeFor(t, "leadFeeCents", "SC", "dog-bites"), feeFor(t, "leadFeeCents", "GA", "car-accidents")], [300, 200, 100]);
  assert.deepEqual([t.billingDay, t.dueDays, t.prorate], [BILLING_DEFAULTS.billingDay, BILLING_DEFAULTS.dueDays, true]);
});

test("the signed-case fee is hard-off with a database or in production", () => {
  const env = process.env as Record<string, string | undefined>;
  const before = { url: env.FFC_LEADS_DATABASE_URL, node: env.NODE_ENV };
  try {
    assert.equal(signedFeeOn(), true);
    env.FFC_LEADS_DATABASE_URL = "postgres://fake";
    assert.equal(signedFeeOn(), false);
    assert.equal(parseTerms({ effectiveOn: today(), signedFeeCents: 100 }, "x"), "signed_fee_off");
    delete env.FFC_LEADS_DATABASE_URL; env.NODE_ENV = "production";
    assert.equal(signedFeeOn(), false);
  } finally {
    if (before.url === undefined) delete env.FFC_LEADS_DATABASE_URL; else env.FFC_LEADS_DATABASE_URL = before.url;
    if (before.node === undefined) delete env.NODE_ENV; else env.NODE_ENV = before.node;
  }
});

test("the AI chat's stop reasons are credit reason codes; a billable flag counts for nothing", async () => {
  const f = await firm("FAKE Money Chat");
  for (const reason of ["client_has_lawyer", "do_not_contact"]) {
    const s = await send(f.id);
    await ack(f.token, s.ref);
    await withdraw(s.lead.id, "ai:chat-v1", { reason });
    assert.deepEqual(owed(f.id, s.ref).sort(), [["credit", -10000, "accrued"], ["lead_fee", 10000, "accrued"]], reason);
  }
  const kept = await send(f.id);
  await ack(f.token, kept.ref);
  await withdraw(kept.lead.id, "ai:chat-v1", { reason: "other", billable: "no" });
  assert.deepEqual(owed(f.id, kept.ref), [["lead_fee", 10000, "accrued"]]);
});

test("an admin records a phone or email confirmation: same fee, once, and the firm sees the lead", async () => {
  const f = await firm("FAKE Money Phone");
  const s = await send(f.id);
  const call = (token: string, body: unknown) => confirm(req(token, "POST", body), { params: Promise.resolve({ id: s.lead.id, referralId: s.ref }) } as never);
  assert.equal((await call("dev-agent-token", { how: "phone" })).status, 403);
  assert.equal((await call(f.token, { how: "phone" })).status, 401);
  assert.equal((await call("dev-token", { how: "fax", note: "x" })).status, 422);
  assert.deepEqual(await (await call("dev-token", { how: "phone", note: "  " })).json(), { ok: false, error: "note_required" });
  assert.deepEqual(owed(f.id), []);
  assert.equal((await call("dev-token", { how: "phone", note: "FAKE Pat said yes" })).status, 200);
  assert.equal((await call("dev-token", { how: "email", note: "FAKE again" })).status, 409);
  await ack(f.token, s.ref);
  assert.deepEqual(owed(f.id), [["lead_fee", 10000, "accrued"]]);
  const row = (await store.audit(s.lead.id)).find((e) => e.action === "referral.confirmed_by_staff")!;
  assert.equal(JSON.stringify(row.detail).includes("Pat"), false);
  assert.equal((await (await myLead(req(f.token), ctx(s.ref))).json()).referral.contact.name, "FAKE Money Person");
});

test("the owner is told the deadline for terms that start later", async () => {
  const f = await firm("FAKE Money Deadline");
  assert.equal(upcomingTerms(f.id), null);
  const later = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  addTerms(f.id, { ...termsVersion(f.id, 1)!, effectiveOn: later }, "t");
  assert.deepEqual(upcomingTerms(f.id), { version: 2, effectiveOn: later });
  assert.equal(termsOk(f.id), true); // still receiving until then
});

test("a person with a lawyer, or who asked not to be contacted, is always credited, whatever the terms say", async () => {
  const f = await firm("FAKE Money Fixed");
  assert.equal((await publish(req("dev-token", "POST", { effectiveOn: today(), leadFeeCents: 100, noticeReason: "FAKE", creditReasons: ["made_up", "test"] }), ctx(f.id))).status, 201);
  assert.deepEqual(termsVersion(f.id, 2)!.creditReasons, ["test", "client_has_lawyer", "do_not_contact"]);
  acceptTerms({ id: f.id }, { creditReasons: [] }); // even a version stored with an empty list
  const s = await send(f.id);
  await ack(f.token, s.ref);
  await withdraw(s.lead.id, "t", { reason: "do_not_contact" });
  assert.deepEqual(owed(f.id, s.ref).sort(), [["credit", -10000, "accrued"], ["lead_fee", 10000, "accrued"]]);
});
