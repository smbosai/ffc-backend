import assert from "node:assert/strict";
import { test } from "node:test";
import { GET as followups, POST as followupsPost } from "../src/app/api/v1/followups/route";
import { GET as readLicences, POST as licences } from "../src/app/api/v1/attorneys/[id]/licences/route";
import { addAcceptance, addTerms, parseTerms, textHash } from "../src/lib/billing/terms";
import { licenceOk, parseLicence, saveLicence } from "../src/lib/licences";
import { licencesDue, licenceTasks } from "../src/lib/licence-tasks";
import { firmCard } from "../src/lib/routing/firm-card";
import { processLead } from "../src/lib/routing/router";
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
const refer = async (leadId: string, firmId: string) => store.refer(leadId, firmId, "t", { fields: null, method: "portal", note: "" });

test("revoking stops the state at once, keeps live referrals and raises an urgent task", async () => {
  const id = await firm("FAKE Revoked Firm", "AL");
  record(id, "AL");
  const had = await lead("AL");
  assert.equal(typeof (await refer(had, id)), "object");
  const body = { revoke: { state: "AL", reason: "suspended", note: "" } };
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
  assert.deepEqual(list.map((t: { leadId: string; why: string }) => [t.leadId, t.why]), [[had, "Suspended"]]);
  const close = { referralId: list[0].referralId, licenseHandled: true };
  assert.equal((await followupsPost(req("dev-agent-token", close))).status, 403);
  assert.equal((await followupsPost(req("dev-token", close))).status, 200);
  assert.equal((await licenceTasks()).length, 0);

  assert.ok((await firmCard(id)).skippedBecause.includes("No license: AL"));
  const log = await store.activity({ attorneyId: id }, 20);
  assert.ok(log.some((e) => e.action === "license.revoked"));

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
