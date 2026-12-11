// One live referral per lead and firm; a second firm needs an admin's reason; one lead + firm is charged once.
import { acceptTerms } from "./terms-helper";
import { test } from "node:test";
import assert from "node:assert/strict";
delete process.env.FFC_LEADS_DATABASE_URL;
import { store } from "../src/lib/store";
import { charges, chargeLeadFee, creditOnWithdraw } from "../src/lib/billing/ledger";
import { processLead, release, reprocess, withdraw } from "../src/lib/routing/router";
import { POST as send } from "../src/app/api/v1/leads/[id]/referrals/route";
import { PATCH as setOutcome } from "../src/app/api/v1/referrals/[id]/route";
import type { Referral } from "../src/lib/types";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) }) as never;
const req = (token: string, body: unknown, method = "POST") => new Request("http://x/", { method, headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
const firm = async (name: string) => acceptTerms(await store.createAttorney({ firm: name, contactName: "", phone: "", email: "", states: ["TN"], cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "" }, "t"));
let n = 0;
const lead = async () => {
  const l = await store.create({ name: "FAKE Twice Person", phone: `55501001${70 + n++}`, email: "", bestTime: "", accidentType: "Car Accidents", date: "", where: "", description: "", policeReport: "", injured: "yes", treatment: "", fault: "no", represented: "no", consentVersion: "2026-12-v1", consentText: "FAKE", source: { url: "", state: "TN", city: "", practice: "car-accidents", lang: "en", utm: {} } }, "website", { ip: "", userAgent: "" });
  await store.setStatus(l.id, "qualified", "t");
  return l.id;
};
const post = async (leadId: string, attorneyId: string, over: object = {}, token = "dev-token") => {
  const r = await send(req(token, { attorneyId, ...over }), ctx(leadId));
  const b = await r.json();
  return [r.status, b.error ?? "", b.referral as Referral] as const;
};
const live = async (leadId: string) => (await store.referrals(leadId)).filter((r) => !["declined", "expired", "withdrawn"].includes(r.outcome));

test("the same firm cannot hold a lead twice, even when two requests arrive together", async () => {
  const a = await firm("FAKE Twice A"), id = await lead();
  const both = await Promise.all([post(id, a.id), post(id, a.id)]);
  assert.deepEqual(both.map((x) => x[0]).sort(), [201, 409]);
  assert.deepEqual((await post(id, a.id, { alsoReason: "FAKE again" })).slice(0, 2), [409, "already_referred"]);
  const [r] = await live(id);
  await setOutcome(req("dev-token", { outcome: "signed" }, "PATCH"), ctx(r.id));
  assert.deepEqual((await post(id, a.id)).slice(0, 2), [409, "already_referred"]);
});

test("a second firm needs an admin and a reason with no contact details; the reason is audited", async () => {
  const a = await firm("FAKE Two A"), b = await firm("FAKE Two B"), id = await lead();
  await post(id, a.id);
  assert.deepEqual((await post(id, b.id)).slice(0, 2), [409, "live_with_another_firm"]);
  assert.equal((await post(id, b.id, { alsoReason: "FAKE agent says so" }, "dev-agent-token"))[0], 403);
  assert.deepEqual((await post(id, b.id, { alsoReason: `ring ${(await store.get(id))!.phone}` })).slice(0, 2), [422, "reason_has_contact"]);
  assert.equal((await post(id, b.id, { alsoReason: "FAKE two kinds of claim" }))[0], 201);
  assert.ok((await store.audit(id)).some((e) => e.action === "referral.created" && e.detail.alsoReason === "FAKE two kinds of claim"));
});

test("the router never adds a second live referral", async () => {
  const a = await firm("FAKE Router A");
  await firm("FAKE Router B");
  const id = await lead();
  await store.setStatus(id, "new", "t");
  await post(id, a.id); // refused: not qualified yet
  await store.setStatus(id, "qualified", "t");
  await post(id, a.id);
  await store.setStatus(id, "new", "t"); // as after a spam clear: processing runs on a lead a firm already holds
  const routed = await processLead(id);
  assert.equal((await live(id)).length, 1);
  assert.notEqual(routed?.queue, "");
  await reprocess(id);
  assert.equal((await live(id)).length, 1);
});

test("a closed referral cannot be revived once the lead was taken back or went elsewhere", async () => {
  const a = await firm("FAKE Closed A"), b = await firm("FAKE Closed B"), id = await lead();
  const first = (await post(id, a.id))[2];
  await release(first.id, id, "expired");
  assert.equal((await setOutcome(req("dev-token", { outcome: "accepted" }, "PATCH"), ctx(first.id))).status, 409);
  await store.setStatus(id, "qualified", "t");
  const second = (await live(id))[0] ?? (await post(id, b.id))[2];
  assert.equal((await setOutcome(req("dev-token", { outcome: "declined" }, "PATCH"), ctx(second.id))).status, 200);
  assert.equal((await setOutcome(req("dev-token", { outcome: "accepted" }, "PATCH"), ctx(second.id))).status, 200); // a slip, nothing else live: allowed
});

test("one lead and one firm are charged once, unless the first charge was credited", async () => {
  const a = await firm("FAKE Fee A");
  const fees = () => charges(a.id).reduce((sum, c) => sum + c.amountCents, 0);
  for (const reason of ["", "duplicate"]) {
    const id = await lead();
    const before = fees();
    const first = (await post(id, a.id))[2];
    await chargeLeadFee(first, "t");
    await withdraw(id, "t", { reason: "other" }); // not a credited reason
    if (reason) await creditOnWithdraw(first, reason, "t");
    await store.setStatus(id, "qualified", "t");
    const again = (await post(id, a.id))[2];
    await chargeLeadFee(again, "t");
    assert.equal(fees() - before, 10000, reason || "still billed");
  }
});
