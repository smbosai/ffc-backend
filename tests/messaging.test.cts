// Threads, firm updates, reminders and disputes: only the firm that holds a lead, only while it holds it.
import { acceptTerms } from "./terms-helper";
import { test } from "node:test";
import assert from "node:assert/strict";
delete process.env.FFC_LEADS_DATABASE_URL;
import { store } from "../src/lib/store";
import { billingStatus, charges } from "../src/lib/billing/ledger";
import { FOLLOW_UP_HOURS, nudge, overdue, sweepFollowUps } from "../src/lib/messaging/followups";
import { thread } from "../src/lib/messaging/threads";
import { createFirstOwner } from "../src/lib/practice/store";
import { pauseFirm, resumeFirm } from "../src/lib/routing/router";
import { POST as login } from "../src/app/api/v1/practice/login/route";
import { POST as join } from "../src/app/api/v1/practice/invites/accept/route";
import { GET as myLead, POST as act } from "../src/app/api/v1/practice/referrals/[id]/route";
import { GET as myList } from "../src/app/api/v1/practice/referrals/route";
import { POST as myBilling } from "../src/app/api/v1/practice/billing/route";
import { GET as staffThread, POST as staffSend } from "../src/app/api/v1/leads/[id]/referrals/[referralId]/messages/route";
import { GET as followUps } from "../src/app/api/v1/followups/route";
import { POST as resolve } from "../src/app/api/v1/attorneys/[id]/disputes/route";
import { PATCH as staffPatch } from "../src/app/api/v1/leads/[id]/route";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) }) as never;
const two = (id: string, referralId: string) => ({ params: Promise.resolve({ id, referralId }) }) as never;
const req = (token: string, method = "GET", body?: unknown) => new Request("http://x/", { method, headers: { authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
const today = () => new Date().toISOString().slice(0, 10);
const PASSWORD = "sample-password-1";

async function firm(name: string) {
  const a = acceptTerms(await store.createAttorney({ firm: name, contactName: "", phone: "", email: "", states: ["AL"], cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "" }, "t"));
  const email = `${name.replace(/\W/g, "").toLowerCase()}@example.com`;
  await join(req("", "POST", { token: await createFirstOwner(a.id, email, "FAKE Owner", "staff-1"), password: PASSWORD }));
  const token = (await (await login(new Request("http://x/", { method: "POST", body: JSON.stringify({ email, password: PASSWORD }) }))).json()).token as string;
  return { id: a.id, token };
}
// Each fake person gets their own number and email: the same ones would link them into one case.
let people = 0;
async function send(firmId: string, token: string, acknowledge = true) {
  people++;
  const l = await store.create({ name: "FAKE Talk Person", phone: `(555) 016-${1000 + people}`, email: `talk${people}@example.com`, bestTime: "", accidentType: "Car Accidents", date: today(), where: "", description: "", policeReport: "", injured: "yes", treatment: "", fault: "no", represented: "no", consentVersion: "2026-12-v1", consentText: "FAKE", source: { url: "", state: "AL", city: "", practice: "car-accidents", lang: "en", utm: {} } }, "website", { ip: "", userAgent: "" });
  await store.setStatus(l.id, "qualified", "t");
  const r = await store.refer(l.id, firmId, "t", { fields: null, method: "portal", note: "" });
  assert.equal(typeof r, "object", String(r));
  const ref = (r as { id: string }).id;
  if (acknowledge) await act(req(token, "POST", { action: "acknowledge" }), ctx(ref));
  return { lead: l, ref };
}
const post = (token: string, ref: string, body: unknown) => act(req(token, "POST", body), ctx(ref));
const read = async (token: string, ref: string) => (await (await myLead(req(token), ctx(ref))).json()).referral;
const error = async (r: Response) => [r.status, (await r.json()).error];

test("a thread is only for the firm holding the lead: not before acknowledge, never another firm, gone when withdrawn", async () => {
  const a = await firm("FAKE Talk A"), b = await firm("FAKE Talk B");
  const s = await send(a.id, a.token, false);
  assert.equal((await staffSend(req("dev-agent-token", "POST", { body: "Hello from FFC" }), two(s.lead.id, s.ref))).status, 201);
  assert.deepEqual((await read(a.token, s.ref)).messages, []);
  assert.deepEqual(await error(await post(a.token, s.ref, { action: "message", body: "early" })), [409, "acknowledge_first"]);
  await post(a.token, s.ref, { action: "acknowledge" });
  const list = await (await myList(req(a.token))).json();
  assert.equal(list.referrals[0].unread, 1);
  const seen = await read(a.token, s.ref);
  assert.deepEqual([seen.messages[0].author, seen.messages[0].body], ["FaultFreeClaims", "Hello from FFC"]);
  assert.equal((await (await myList(req(a.token))).json()).referrals[0].unread, 0);

  assert.equal((await myLead(req(b.token), ctx(s.ref))).status, 404);
  assert.equal((await post(b.token, s.ref, { action: "message", body: "hi" })).status, 404);
  assert.equal((await staffThread(req(a.token), two(s.lead.id, s.ref))).status, 401);

  for (const body of [`call ${s.lead.phone} please`, `mail ${s.lead.email}`]) {
    assert.deepEqual(await error(await post(a.token, s.ref, { action: "message", body })), [422, "has_contact"]);
    assert.deepEqual(await error(await staffSend(req("dev-token", "POST", { body }), two(s.lead.id, s.ref))), [422, "has_contact"]);
  }
  assert.equal((await post(a.token, s.ref, { action: "message", body: "<b>plain</b> text" })).status, 200);
  const unreadForStaff = await (await followUps(req("dev-token"))).json();
  assert.equal(unreadForStaff.unread.find((t: { referralId: string }) => t.referralId === s.ref).count, 1);
  assert.equal(JSON.stringify(await store.audit(s.lead.id)).includes("plain"), false); // message text never in the audit

  await staffPatch(req("dev-token", "PATCH", { status: "closed_lost", reason: "changed_mind" }), ctx(s.lead.id));
  assert.equal((await myLead(req(a.token), ctx(s.ref))).status, 404);
  assert.equal((await post(a.token, s.ref, { action: "message", body: "still there?" })).status, 404);
  assert.deepEqual(await error(await staffSend(req("dev-token", "POST", { body: "x" }), two(s.lead.id, s.ref))), [409, "closed"]);
});

test("Signed moves the lead and charges exactly one signed-case fee; final answers stay final", async () => {
  const f = await firm("FAKE Talk Signed");
  const s = await send(f.id, f.token);
  assert.deepEqual(await error(await post(f.token, s.ref, { action: "outcome", outcome: "signed" })), [409, "bad_date"]);
  assert.deepEqual(await error(await post(f.token, s.ref, { action: "outcome", outcome: "contacted", date: "2020-01-01" })), [409, "bad_date"]);
  assert.deepEqual(await error(await post(f.token, s.ref, { action: "outcome", outcome: "not_signed", reason: "nope" })), [409, "bad_reason"]);
  assert.equal((await post(f.token, s.ref, { action: "outcome", outcome: "contacted", date: today() })).status, 200);
  assert.equal(billingStatus(s.ref, false), "accrued");
  assert.equal((await post(f.token, s.ref, { action: "outcome", outcome: "signed", date: today() })).status, 200);
  assert.deepEqual(await error(await post(f.token, s.ref, { action: "outcome", outcome: "signed", date: today() })), [409, "final"]);
  assert.equal((await store.get(s.lead.id))!.status, "signed");
  assert.equal(charges(f.id).filter((c) => c.type === "signed_fee" && c.status === "accrued").length, 1);
  await staffPatch(req("dev-token", "PATCH", { status: "sent_to_attorney" }), ctx(s.lead.id));
  assert.equal(charges(f.id).find((c) => c.type === "signed_fee")!.status, "void");
  assert.equal((await store.referrals(s.lead.id))[0].outcome, "accepted"); // open again
});

test("reminders at 48 h, 7, 30 and 60 days, once each, until final; not when paused or withdrawn", async () => {
  const f = await firm("FAKE Talk Remind");
  const s = await send(f.id, f.token), done = await send(f.id, f.token), gone = await send(f.id, f.token);
  await post(f.token, done.ref, { action: "outcome", outcome: "not_signed", reason: "no_case" });
  await staffPatch(req("dev-token", "PATCH", { status: "closed_lost", reason: "changed_mind" }), ctx(gone.lead.id));
  const reminders = (ref: string) => thread(ref).filter((m) => m.from === "system").length;
  const at = (hours: number) => Date.now() + hours * 3600_000;
  await sweepFollowUps(at(1));
  assert.equal(reminders(s.ref), 0);
  await sweepFollowUps(at(FOLLOW_UP_HOURS[0] + 1)); await sweepFollowUps(at(FOLLOW_UP_HOURS[0] + 2));
  assert.deepEqual([reminders(s.ref), reminders(done.ref), reminders(gone.ref)], [1, 0, 0]);
  const late = (await overdue(at(FOLLOW_UP_HOURS[0] + 3))).map((x) => x.referralId);
  assert.deepEqual([late.includes(s.ref), late.includes(done.ref), late.includes(gone.ref)], [true, false, false]);
  assert.equal(await nudge(s.ref, "staff-1", at(50)), "ok");
  assert.equal(await nudge(s.ref, "staff-1", at(51)), "too_soon");
  assert.equal(await nudge(done.ref, "staff-1", at(50)), "not_found");
  await pauseFirm(f.id, { by: "ffc", reason: "capacity", note: "", resumeOn: "" }, "t");
  await sweepFollowUps(at(FOLLOW_UP_HOURS[1] + 1));
  assert.equal(reminders(s.ref), 2); // the first reminder and the nudge, nothing while paused
  await resumeFirm(f.id, "t");
  await sweepFollowUps(at(FOLLOW_UP_HOURS[1] + 1));
  assert.equal(reminders(s.ref), 3);
  await post(f.token, s.ref, { action: "outcome", outcome: "signed", date: today() });
  await sweepFollowUps(at(FOLLOW_UP_HOURS[3] + 1));
  assert.equal(reminders(s.ref), 3);
});

test("an owner disputes their own charge; only an admin settles it; a voided charge does not come back", async () => {
  const f = await firm("FAKE Talk Dispute"), other = await firm("FAKE Talk Other");
  const s = await send(f.id, f.token), v = await send(f.id, f.token);
  const fee = (ref: string, type = "lead_fee") => charges(f.id).find((c) => c.referralId === ref && c.type === type)!;
  const dispute = (token: string, chargeId: string, note: string) => myBilling(req(token, "POST", { action: "dispute", chargeId, note }));
  assert.equal((await dispute(other.token, fee(s.ref).id, "mine")).status, 404);
  assert.deepEqual(await error(await dispute(f.token, fee(s.ref).id, `number ${s.lead.phone.replace(/\D/g, "")} is wrong`)), [422, "has_contact"]);
  assert.equal((await dispute(f.token, fee(s.ref).id, "Number did not work")).status, 200);
  assert.equal(billingStatus(s.ref, false), "disputed");
  assert.equal((await dispute(f.token, fee(s.ref).id, "again")).status, 409);
  const disputed = async (token: string) => (await (await followUps(req(token))).json()).disputes.length;
  assert.equal(await disputed("dev-agent-token"), 0);
  assert.ok((await disputed("dev-token")) >= 1);
  const settle = (token: string, firmId: string, body: object) => resolve(req(token, "POST", body), ctx(firmId));
  const body = { chargeId: fee(s.ref).id, resolution: "adjust", amountCents: 4000 };
  assert.equal((await settle("dev-agent-token", f.id, body)).status, 403);
  assert.equal((await settle("dev-token", other.id, body)).status, 404);
  assert.equal((await settle("dev-token", f.id, { ...body, amountCents: 10000 })).status, 422);
  assert.equal((await settle("dev-token", f.id, body)).status, 200);
  assert.deepEqual(charges(f.id).filter((c) => c.referralId === s.ref).map((c) => [c.type, c.amountCents, c.status]).sort(), [["adjustment", -6000, "accrued"], ["lead_fee", 10000, "accrued"]]);
  // A withdrawal after an adjustment credits only what was still owed.
  await staffPatch(req("dev-token", "PATCH", { status: "closed_lost", reason: "duplicate" }), ctx(s.lead.id));
  assert.equal(fee(s.ref, "credit").amountCents, -4000);

  await post(f.token, v.ref, { action: "outcome", outcome: "signed", date: today() });
  assert.equal((await dispute(f.token, fee(v.ref, "signed_fee").id, "Signed with a partner firm")).status, 200);
  assert.equal((await settle("dev-token", f.id, { chargeId: fee(v.ref, "signed_fee").id, resolution: "void" })).status, 200);
  await staffPatch(req("dev-token", "PATCH", { status: "sent_to_attorney" }), ctx(v.lead.id));
  await staffPatch(req("dev-token", "PATCH", { status: "signed" }), ctx(v.lead.id));
  assert.equal(fee(v.ref, "signed_fee").status, "void");
});
