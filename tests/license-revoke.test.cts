import assert from "node:assert/strict";
import { test } from "node:test";
import { GET as followups, POST as followupsPost } from "../src/app/api/v1/followups/route";
import { GET as readLicences, POST as licences } from "../src/app/api/v1/attorneys/[id]/licences/route";
import { charges, chargeLeadFee } from "../src/lib/billing/ledger";
import { referralState } from "../src/lib/practice/referral-state";
import { addAcceptance, addTerms, parseTerms, textHash } from "../src/lib/billing/terms";
import { licenceOk, parseLicence, saveLicence } from "../src/lib/licences";
import { licencesDue, licenceTasks } from "../src/lib/licence-tasks";
import { firmCard } from "../src/lib/routing/firm-card";
import { processLead, routingRecords } from "../src/lib/routing/router";
import { store } from "../src/lib/store";

const req = (token: string, body?: object) => new Request("http://x", { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const DAY = 86_400_000;
const date = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
const LICENCE = { holder: "FAKE Attorney", number: "FAKE-123", verifiedOn: date(-1), via: "FAKE bar lookup" };
const record = (id: string, state: string, extra: object = {}) => saveLicence(id, { ...LICENCE, state, by: "t", ...extra });

async function firm(name: string, state: string) {
  const a = await store.createAttorney({ firm: name, contactName: "", phone: "", email: "", states: [state], cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "" }, "staff-1");
  const t = addTerms(a.id, parseTerms({ effectiveOn: date(0), leadFeeCents: 10000 }, a.id, Date.now()) as never, "staff-1");
  addAcceptance({ attorneyId: a.id, version: t.version, memberId: "t", ip: "", userAgent: "t", textHash: textHash(t) });
  return a.id;
}
let n = 0;
async function lead(state: string, status: "qualified" | "new" = "qualified") {
  n++;
  const l = await store.create({ name: `FAKE Person ${n}`, phone: `555019${String(1000 + n)}`, email: "", bestTime: "", accidentType: "Car Accidents", date: date(0), where: "", description: "", policeReport: "", injured: "yes", treatment: "", fault: "no", represented: "no", consentVersion: "2026-12-v1", consentText: "FAKE", source: { url: "", state, city: "", practice: "car-accidents", lang: "en", utm: {} } }, "website", { ip: "", userAgent: "" });
  await store.setStatus(l.id, status, "t");
  return l.id;
}
// Auto-assign is on only in development; a re-route needs it.
async function autoOn<T>(run: () => Promise<T>): Promise<T> {
  const env = process.env as Record<string, string | undefined>, before = env.NODE_ENV;
  env.NODE_ENV = "development";
  try { return await run(); } finally { if (before === undefined) delete env.NODE_ENV; else env.NODE_ENV = before; }
}
const refer = async (leadId: string, firmId: string) => store.refer(leadId, firmId, "t", { fields: null, method: "portal", note: "" });

test("a lapse stops the state at once, keeps live referrals and raises an urgent task", async () => {
  const id = await firm("FAKE Revoked Firm", "AL");
  record(id, "AL");
  const had = await lead("AL");
  assert.equal(typeof (await refer(had, id)), "object");
  const body = { revoke: { state: "AL", reason: "lapsed", note: "" } };
  assert.equal((await licences(req("dev-agent-token", body), ctx(id))).status, 403);
  assert.equal((await licences(req("dev-token", { revoke: { state: "AL", reason: "other", note: " " } }), ctx(id))).status, 422);
  assert.equal((await licences(req("dev-token", { revoke: { state: "AL", reason: "bored" } }), ctx(id))).status, 422);
  assert.equal((await licences(req("dev-token", { revoke: { state: "MS", reason: "lapsed" } }), ctx(id))).status, 404);
  assert.equal((await licences(req("dev-token", body), ctx(id))).status, 200);

  assert.equal(await refer(await lead("AL"), id), "no_license");
  const next = await lead("AL", "new");
  assert.equal((await processLead(next))?.attorneyId, "");
  assert.equal((await store.referrals(had))[0].outcome, "pending"); // nothing withdrawn
  assert.ok((await store.audit(had)).every((e) => e.action !== "practice.revoked"));
  assert.equal((await (await readLicences(req("dev-token"), ctx(id))).json()).licences[0].status, "revoked");

  const list = (await (await followups(req("dev-agent-token"))).json()).licenseTasks;
  assert.deepEqual(list.map((t: { leadId: string; why: string }) => [t.leadId, t.why]), [[had, "Lapsed"]]);
  const close = { referralId: list[0].referralId, licenseHandled: true };
  assert.equal((await followupsPost(req("dev-agent-token", close))).status, 403);
  assert.equal((await followupsPost(req("dev-token", close))).status, 200);
  assert.equal((await licenceTasks()).length, 0);

  assert.ok((await firmCard(id)).skippedBecause.includes("No license: AL"));
  const log = await store.activity({ attorneyId: id }, 20);
  assert.ok(log.some((e) => e.action === "license.revoked"));

  assert.equal((await licences(req("dev-token", body), ctx(id))).status, 404); // already revoked
  // A new check restores the state.
  assert.equal((await licences(req("dev-token", { ...LICENCE, state: "AL" }), ctx(id))).status, 201);
  assert.equal(licenceOk(id, "AL"), true);
});

test("a re-verify date: reminder 14 days before, unverified after it", async () => {
  const id = await firm("FAKE Dated Firm", "MS");
  assert.equal(parseLicence({ ...LICENCE, state: "MS", reverifyBy: date(-1) }, "t"), null);
  record(id, "MS", { reverifyBy: date(15) });
  assert.equal((await licencesDue()).some((d) => d.attorneyId === id), false);
  assert.deepEqual((await licencesDue(Date.now() + DAY)).filter((d) => d.attorneyId === id).map((d) => d.expired), [false]);
  const had = await lead("MS");
  assert.equal(typeof (await refer(had, id)), "object");
  assert.equal(licenceOk(id, "MS", Date.now() + 15 * DAY), true); // the date itself still counts
  assert.equal(licenceOk(id, "MS", Date.now() + 16 * DAY), false);
  assert.deepEqual((await licenceTasks(Date.now() + 16 * DAY)).map((t) => t.why), ["Re-verify date passed"]);
  record(id, "MS", { reverifyBy: date(-2) });
  assert.equal(await refer(await lead("MS"), id), "no_license");
  assert.equal((await licenceTasks()).some((t) => t.leadId === had), true);
});

async function licensedFirm(name: string, state: string) {
  const id = await firm(name, state);
  assert.equal((await licences(req("dev-token", { ...LICENCE, state }), ctx(id))).status, 201);
  return id;
}

for (const reason of ["suspended", "disbarred"]) test(`${reason}: unsigned leads are taken back, credited and re-routed; signed cases stay for staff`, async () => {
  const state = reason === "suspended" ? "SC" : "GA";
  const bad = await licensedFirm(`FAKE ${reason} Firm`, state);
  const [open, signed] = [await lead(state), await lead(state)];
  const openRef = await refer(open, bad), signedRef = await refer(signed, bad);
  assert.ok(typeof openRef !== "string" && typeof signedRef !== "string");
  await chargeLeadFee(openRef, "t");
  await store.setReferralOutcome(signedRef.id, "signed", "t");
  const other = await licensedFirm(`FAKE ${reason} Backup`, state);
  // A lapse first takes nothing back; raising it to suspended/disbarred does.
  assert.deepEqual(await (await licences(req("dev-token", { revoke: { state, reason: "lapsed" } }), ctx(bad))).json(), { ok: true, withdrawn: 0, rerouted: 0 });
  assert.deepEqual(await autoOn(async () => (await licences(req("dev-token", { revoke: { state, reason } }), ctx(bad))).json()), { ok: true, withdrawn: 1, rerouted: 1 });

  const refs = await store.referrals(open);
  assert.deepEqual(refs.map((r) => [r.attorneyId, r.outcome]).sort(), [[bad, "withdrawn"], [other, "pending"]].sort());
  assert.ok(referralState(openRef.id).revokedAt); // the firm has lost access
  assert.deepEqual(charges(bad).map((c) => [c.type, c.amountCents]).sort(), [["credit", -10000], ["lead_fee", 10000]]);
  assert.equal((await store.referrals(signed))[0].outcome, "signed");
  assert.ok(!referralState(signedRef.id).revokedAt);
  assert.deepEqual((await licenceTasks()).filter((t) => t.attorneyId === bad).map((t) => [t.leadId, t.signed]), [[signed, true]]);
});

test("disbarred with no other licensed firm: the lead goes back to staff", async () => {
  const bad = await licensedFirm("FAKE Only Firm", "TN");
  const id = await lead("TN");
  await refer(id, bad);
  assert.deepEqual(await (await licences(req("dev-token", { revoke: { state: "TN", reason: "disbarred" } }), ctx(bad))).json(), { ok: true, withdrawn: 1, rerouted: 0 });
  assert.equal((await store.get(id))!.status, "qualified");
  assert.ok((await store.notes(id)).some((x) => x.body.startsWith("URGENT: taken back from FAKE Only Firm")));
});

test("with auto-assign off, a take-back never moves the lead to another firm: it waits for staff", async () => {
  const bad = await licensedFirm("FAKE Off Firm", "LA");
  const id = await lead("LA");
  await refer(id, bad);
  await licensedFirm("FAKE Off Backup", "LA");
  assert.deepEqual(await (await licences(req("dev-token", { revoke: { state: "LA", reason: "suspended" } }), ctx(bad))).json(), { ok: true, withdrawn: 1, rerouted: 0 });
  assert.deepEqual((await store.referrals(id)).map((r) => r.outcome), ["withdrawn"]);
  assert.equal(routingRecords().find((r) => r.leadId === id)?.queue, "firm_license_revoked");
  assert.equal((await store.get(id))!.status, "qualified");
});

test("a suspension can be raised to a disbarment, never lowered", async () => {
  const id = await licensedFirm("FAKE Raised Firm", "NC");
  const revoke = async (reason: string) => (await licences(req("dev-token", { revoke: { state: "NC", reason } }), ctx(id))).status;
  assert.deepEqual([await revoke("suspended"), await revoke("suspended"), await revoke("lapsed"), await revoke("disbarred"), await revoke("suspended")], [200, 404, 404, 200, 404]);
});
