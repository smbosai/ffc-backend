import { acceptTerms } from "./terms-helper";
import { test } from "node:test";
import assert from "node:assert/strict";
import { moveError, needsReason, referBlock, releasesFirm } from "../src/lib/moves";
import { STATUSES } from "../src/lib/types";
import { PATCH } from "../src/app/api/v1/leads/[id]/route";
import { POST as refer } from "../src/app/api/v1/leads/[id]/referrals/route";
import { POST as addAttorney } from "../src/app/api/v1/attorneys/route";
import { store } from "../src/lib/store";

delete process.env.FFC_LEADS_DATABASE_URL;

test("moves go back and forth freely; Sent only by referral, Signed only from Sent", () => {
  for (const from of STATUSES) for (const to of STATUSES) {
    const refused = from !== to && ((to === "sent_to_attorney" && from !== "signed") || (to === "signed" && from !== "sent_to_attorney"));
    assert.equal(moveError({ status: from }, to) === null, !refused, `${from} -> ${to}`);
    assert.equal(releasesFirm(from, to), (from === "sent_to_attorney" || from === "signed") && to !== "sent_to_attorney" && to !== "signed", `release ${from} -> ${to}`);
  }
  assert.match(moveError({ status: "qualified" }, "sent_to_attorney")!, /Use Refer/);
  assert.match(moveError({ status: "contacted" }, "signed")!, /sent to an attorney/);
  assert.equal(needsReason("new", "closed_lost"), true);
  assert.equal(needsReason("qualified", "new"), false);
});

test("the system may only move to Qualified, from New or from Sent (referral taken back)", () => {
  assert.equal(moveError({ status: "new" }, "qualified", "system"), null);
  for (const from of STATUSES) for (const to of STATUSES)
    if (from !== to && !((from === "new" || from === "sent_to_attorney" || from === "contacted") && to === "qualified")) assert.notEqual(moveError({ status: from }, to, "system"), null, `${from} -> ${to}`);
});

test("a move decided on a stale status is refused by the store, with no audit row", async () => {
  assert.equal(await store.setStatus("sample-0", "contacted", "t", "qualified"), "conflict");
  assert.equal((await store.get("sample-0"))!.status, "new");
  assert.equal((await store.audit("sample-0")).some((e) => e.action === "lead.status_changed"), false);
});

test("referral needs a qualified lead without a lawyer", () => {
  assert.equal(referBlock({ status: "qualified", represented: "no" }), null);
  assert.equal(referBlock({ status: "new", represented: "no" }), "not_qualified");
  assert.equal(referBlock({ status: "closed_lost", represented: "" }), "not_qualified");
  assert.equal(referBlock({ status: "qualified", represented: "yes" }), "represented");
});

test("the API enforces the same rules, writes one audit row per move and none for a refused one", async () => {
  const H = { authorization: "Bearer dev-token", "content-type": "application/json" };
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) }) as never;
  const l = await store.create({ name: "FAKE Move", phone: "5550100095", email: "", bestTime: "", accidentType: "Car Accidents", date: "", where: "", description: "", policeReport: "", injured: "", treatment: "", fault: "", represented: "", consentVersion: "2026-12-v1", consentText: "FAKE", source: { url: "", state: "FL", city: "", practice: "car-accidents", lang: "en", utm: {} } }, "website", { ip: "", userAgent: "" });
  const move = async (status: string) => { const r = await PATCH(new Request("http://x/", { method: "PATCH", headers: H, body: JSON.stringify({ status }) }), ctx(l.id)); return [r.status, (await r.json()).error]; };
  const rows = async () => (await store.audit(l.id)).filter((e) => e.action === "lead.status_changed").length;
  const firm = await (await addAttorney(new Request("http://x/", { method: "POST", headers: H, body: JSON.stringify({ firm: "FAKE Move Firm", states: ["FL"], languages: ["en"], allAccidentTypes: true }) }))).json();
  acceptTerms(firm.attorney);
  const send = async () => { const r = await refer(new Request("http://x/", { method: "POST", headers: H, body: JSON.stringify({ attorneyId: firm.attorney.id }) }), ctx(l.id)); return [r.status, (await r.json()).error]; };

  assert.deepEqual(await move("signed"), [409, "move_not_allowed"]);
  assert.deepEqual(await move("closed_lost"), [422, "reason_required"]);
  assert.deepEqual(await move("sent_to_attorney"), [409, "move_not_allowed"]);
  assert.deepEqual(await send(), [409, "not_qualified"]);
  assert.equal(await rows(), 0);
  assert.deepEqual(await move("contacted"), [200, undefined]);
  assert.deepEqual(await move("qualified"), [200, undefined]);
  assert.equal(await rows(), 2);
  assert.deepEqual(await send(), [201, undefined]);
  assert.equal((await store.get(l.id))!.status, "sent_to_attorney");
  assert.deepEqual(await move("signed"), [200, undefined]);
});
