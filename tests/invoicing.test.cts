// Invoices: total = what is unbilled plus the prorated monthly fee, nothing billed twice, disputed held, void releases.
import { acceptTerms } from "./terms-helper";
import { test } from "node:test";
import assert from "node:assert/strict";
delete process.env.FFC_LEADS_DATABASE_URL;
process.env.FFC_BILLING_WEBHOOK_SECRET = "FAKE-local-webhook-secret";
import { store } from "../src/lib/store";
import { charges } from "../src/lib/billing/ledger";
import { currentPeriod, draftFor, invoiceById, monthlyLines, total, type Invoice } from "../src/lib/billing/invoices";
import { mockProvider, signMock } from "../src/lib/billing/provider";
import { createFirstOwner } from "../src/lib/practice/store";
import { POST as login } from "../src/app/api/v1/practice/login/route";
import { POST as join } from "../src/app/api/v1/practice/invites/accept/route";
import { POST as act } from "../src/app/api/v1/practice/referrals/[id]/route";
import { POST as myBilling } from "../src/app/api/v1/practice/billing/route";
import { GET as myInvoices } from "../src/app/api/v1/practice/invoices/route";
import { GET as myInvoice } from "../src/app/api/v1/practice/invoices/[id]/route";
import { GET as staffInvoices, POST as generate } from "../src/app/api/v1/billing/invoices/route";
import { POST as change } from "../src/app/api/v1/billing/invoices/[id]/route";
import { POST as webhook } from "../src/app/api/v1/billing/webhook/route";
import { POST as resolve } from "../src/app/api/v1/attorneys/[id]/disputes/route";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) }) as never;
const req = (token: string, method = "GET", body?: unknown) => new Request("http://x/", { method, headers: { authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
const period = currentPeriod();
const [y, m] = period.split("-").map(Number);
const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
const PASSWORD = "sample-password-1";

async function firm(name: string, over: Parameters<typeof acceptTerms>[1] = {}) {
  const a = acceptTerms(await store.createAttorney({ firm: name, contactName: "", phone: "", email: "", states: ["MS"], cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "" }, "t"), over);
  const email = `${name.replace(/\W/g, "").toLowerCase()}@example.com`;
  await join(req("", "POST", { token: await createFirstOwner(a.id, email, "FAKE Owner", "staff-1"), password: PASSWORD }));
  const token = (await (await login(new Request("http://x/", { method: "POST", body: JSON.stringify({ email, password: PASSWORD }) }))).json()).token as string;
  return { id: a.id, token };
}
// Each fake person gets their own number and email: the same ones would link them into one case.
let people = 0;
async function lead(f: { id: string; token: string }) {
  people++;
  const l = await store.create({ name: "FAKE Invoice Person", phone: `555015${1000 + people}`, email: `invoice-person${people}@example.com`, bestTime: "", accidentType: "Car Accidents", date: "", where: "", description: "", policeReport: "", injured: "yes", treatment: "", fault: "no", represented: "no", consentVersion: "2026-12-v1", consentText: "FAKE", source: { url: "", state: "MS", city: "", practice: "car-accidents", lang: "en", utm: {} } }, "website", { ip: "", userAgent: "" });
  await store.setStatus(l.id, "qualified", "t");
  const r = await store.refer(l.id, f.id, "t", { fields: null, method: "portal", note: "" });
  assert.equal(typeof r, "object", String(r));
  const ref = (r as { id: string }).id;
  await act(req(f.token, "POST", { action: "acknowledge" }), ctx(ref));
  return charges(f.id).find((c) => c.referralId === ref)!;
}
const draft = async (firmId: string, p = period) => (await draftFor(firmId, p, "t")) as Invoice;
const doIt = (i: Invoice, body: object, token = "dev-token") => change(req(token, "POST", body), ctx(i.id));

test("a draft is the unbilled charges plus the monthly fee by the day; nothing is billed twice", async () => {
  const f = await firm("FAKE Inv One", { monthlyFeeCents: 31000, monthlyStart: "2026-01-01" });
  await lead(f); await lead(f);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate(), left = days - new Date().getUTCDate() + 1; // accepted today
  const monthly = Math.round((31000 * left) / days);
  const i = await draft(f.id);
  assert.equal(total(i), 20000 + monthly);
  assert.equal(await draftFor(f.id, period, "t"), "exists");
  const after = await draft(f.id, next);
  assert.deepEqual(after.lines.map((l) => [l.kind, l.amountCents]), [["monthly", 31000]]); // the two lead fees are taken
  assert.equal(JSON.stringify(i.lines).match(/Invoice Person|555015|invoice-person/), null);
});

test("proration off charges the whole month; no fee before the start or after the end", async () => {
  const whole = await firm("FAKE Inv Whole", { monthlyFeeCents: 5000, monthlyStart: "2026-01-01", prorate: false });
  assert.deepEqual(monthlyLines(whole.id, period).map((l) => l.amountCents), [5000]);
  const ended = await firm("FAKE Inv Ended", { monthlyFeeCents: 5000, monthlyStart: "2026-01-01", monthlyEnd: "2026-01-31" });
  assert.deepEqual(monthlyLines(ended.id, period), []);
});

test("disputed charges are held; a draft that went stale cannot be issued; void releases everything", async () => {
  const f = await firm("FAKE Inv Held");
  const a = await lead(f), b = await lead(f);
  await myBilling(req(f.token, "POST", { action: "dispute", chargeId: a.id, note: "FAKE wrong" }));
  const i = await draft(f.id);
  assert.equal(total(i), 10000);
  await myBilling(req(f.token, "POST", { action: "dispute", chargeId: b.id, note: "FAKE also wrong" }));
  assert.deepEqual([(await doIt(i, { action: "issue" })).status, i.status], [409, "draft"]);
  await resolve(req("dev-token", "POST", { chargeId: b.id, resolution: "keep" }), ctx(f.id));
  assert.equal((await doIt(i, { action: "issue" })).status, 200);
  assert.equal((await doIt(i, { action: "void" })).status, 422); // needs a reason
  assert.equal((await doIt(i, { action: "void", reason: "FAKE error" })).status, 200);
  assert.equal(charges(f.id).find((c) => c.id === b.id)!.invoiceId, undefined);
  assert.equal(total(await draft(f.id)), 10000);
});

test("issued invoices are immutable; numbers have no gaps; later changes go on the next invoice or a credit note", async () => {
  const f = await firm("FAKE Inv Issued");
  const a = await lead(f), b = await lead(f);
  const i = await draft(f.id);
  assert.equal((await doIt(i, { action: "add_line", amountCents: -500, reason: "FAKE goodwill" })).status, 200);
  assert.equal((await doIt(i, { action: "add_line", amountCents: -99999, reason: "too much" })).status, 422);
  await doIt(i, { action: "issue" });
  assert.match(i.number, /^SAMPLE-\d{4}$/);
  assert.equal(total(i), 19500);
  assert.equal(i.externalId, `mock_${i.number}`);
  assert.equal((await doIt(i, { action: "add_line", amountCents: 100, reason: "x" })).status, 409);

  await myBilling(req(f.token, "POST", { action: "dispute", chargeId: a.id, note: "FAKE billed in error" }));
  await resolve(req("dev-token", "POST", { chargeId: a.id, resolution: "void" }), ctx(f.id));
  assert.equal(total(i), 19500); // unchanged
  await lead(f); await lead(f);
  const second = await draft(f.id, next);
  assert.deepEqual(second.lines.map((l) => `${l.kind} ${l.amountCents}`).sort(), ["charge 10000", "charge 10000", "reversal -10000"]);
  await doIt(second, { action: "issue" });
  assert.equal(Number(second.number.slice(-4)), Number(i.number.slice(-4)) + 1);

  assert.equal((await doIt(i, { action: "credit_note", amountCents: 99999, reason: "x" })).status, 422);
  await doIt(i, { action: "paid" });
  assert.equal((await doIt(i, { action: "void", reason: "x" })).status, 409);
  assert.equal((await doIt(i, { action: "credit_note", amountCents: 2000, reason: "FAKE refund" })).status, 200);
  assert.equal(b.invoiceId, i.id);
});

test("only admins run billing; an owner sees only their own issued invoices", async () => {
  const f = await firm("FAKE Inv Mine"), other = await firm("FAKE Inv Theirs");
  await lead(f); await lead(other);
  assert.equal((await staffInvoices(req("dev-agent-token"))).status, 403);
  assert.equal((await staffInvoices(req(f.token))).status, 401);
  assert.equal((await generate(req("dev-token", "POST", { period: "2099-01" }))).status, 422);
  const mine = await draft(f.id), theirs = await draft(other.id);
  assert.deepEqual((await (await myInvoices(req(f.token))).json()).invoices, []); // drafts are not shown
  assert.equal((await doIt(mine, { action: "issue" }, "dev-agent-token")).status, 403);
  await doIt(mine, { action: "issue" }); await doIt(theirs, { action: "issue" });
  const seen = (await (await myInvoices(req(f.token))).json()).invoices;
  assert.deepEqual(seen.map((x: { id: string }) => x.id), [mine.id]);
  assert.equal("externalId" in seen[0], false);
  assert.equal((await myInvoice(req(f.token), ctx(theirs.id))).status, 404);
});

test("the payment webhook needs a right signature and counts each event once", async () => {
  const f = await firm("FAKE Inv Hook");
  await lead(f);
  const i = await draft(f.id);
  await doIt(i, { action: "issue" });
  const event = (over: object) => JSON.stringify({ eventId: "evt-1", externalId: i.externalId, status: "paid", amountCents: 10000, currency: "usd", ...over });
  const body = event({});
  const deliver = (b: string) => webhook(new Request("http://x/", { method: "POST", headers: { "x-billing-signature": signMock(b, "FAKE-local-webhook-secret") }, body: b }));
  assert.equal((await deliver(event({ eventId: "evt-short", amountCents: 1 }))).status, 200);
  assert.equal((await deliver(event({ eventId: "evt-eur", currency: "eur" }))).status, 200);
  assert.equal(invoiceById(i.id)!.status, "issued"); // neither matched
  assert.equal((await deliver("x".repeat(30_000))).status, 413);
  const call = (signature: string) => webhook(new Request("http://x/", { method: "POST", headers: { "x-billing-signature": signature }, body }));
  assert.equal((await call("0".repeat(64))).status, 401);
  assert.equal((await call(signMock(body, "FAKE-local-webhook-secret", Math.floor(Date.now() / 1000) - 3600))).status, 401); // an old, replayed one
  assert.equal(invoiceById(i.id)!.status, "issued");
  const good = signMock(body, "FAKE-local-webhook-secret");
  assert.equal((await call(good)).status, 200);
  assert.equal((await call(good)).status, 200);
  assert.equal(invoiceById(i.id)!.status, "paid");
  const rows = async (action: string) => (await store.audit(null as never)).filter((e) => e.action === action && e.detail.invoiceId === i.id).length;
  assert.equal(await rows("invoice.paid"), 1);
  await deliver(event({ eventId: "evt-2" })); // a second payment for a paid invoice
  assert.equal(await rows("invoice.payment_unmatched"), 3);
  assert.match(invoiceById(i.id)!.paymentIssue!, /refund/);
});

test("if the provider fails, the draft stays a draft and no number is used", async () => {
  const f = await firm("FAKE Inv Fail");
  await lead(f);
  const i = await draft(f.id);
  const real = mockProvider.createInvoice;
  mockProvider.createInvoice = async () => { throw new Error("FAKE provider down"); };
  const r = await doIt(i, { action: "issue" });
  mockProvider.createInvoice = real;
  assert.deepEqual([r.status, (await r.json()).error, i.status, i.number, i.externalId], [409, "provider_failed", "draft", "", ""]);
  assert.equal((await doIt(i, { action: "issue" })).status, 200);
  assert.match(i.number, /^SAMPLE-\d{4}$/);
});

test("a firm never sees a discarded draft; a voided issued invoice stays, with its number", async () => {
  const f = await firm("FAKE Inv Discard");
  await lead(f);
  const discarded = await draft(f.id);
  await doIt(discarded, { action: "void", reason: "FAKE wrong month" });
  const seen = async () => (await (await myInvoices(req(f.token))).json()).invoices as { id: string; number: string; status: string }[];
  assert.deepEqual(await seen(), []);
  assert.equal((await myInvoice(req(f.token), ctx(discarded.id))).status, 404);
  assert.ok((await (await staffInvoices(req("dev-token"))).json()).invoices.some((x: { id: string }) => x.id === discarded.id));
  const issued = await draft(f.id);
  await doIt(issued, { action: "issue" });
  await doIt(issued, { action: "void", reason: "FAKE sent in error" });
  assert.deepEqual((await seen()).map((x) => [x.id, x.status, x.number]), [[issued.id, "void", issued.number]]);
});

test("a later good payment clears a failed attempt, but keeps a note of money that did not match", async () => {
  for (const [bad, left] of [[{ status: "payment_failed" }, undefined], [{ amountCents: 1 }, /refund/]] as const) {
    const f = await firm(`FAKE Inv Retry ${"status" in bad ? "failed" : "short"}`);
    await lead(f);
    const i = await draft(f.id);
    await doIt(i, { action: "issue" });
    for (const [eventId, over] of [[`a-${i.id}`, bad], [`b-${i.id}`, {}]] as const) {
      const body = JSON.stringify({ eventId, externalId: i.externalId, status: "paid", amountCents: 10000, currency: "usd", ...over });
      await webhook(new Request("http://x/", { method: "POST", headers: { "x-billing-signature": signMock(body, "FAKE-local-webhook-secret") }, body }));
    }
    assert.equal(i.status, "paid");
    if (left) assert.match(i.paymentIssue!, left); else assert.equal(i.paymentIssue, undefined);
  }
});
