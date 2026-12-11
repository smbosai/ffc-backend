// The admin Activity view: admin only, per lead and per firm, old -> new, and never any personal data.
import { test } from "node:test";
import assert from "node:assert/strict";
delete process.env.FFC_LEADS_DATABASE_URL;
import { store } from "../src/lib/store";
import { describe } from "../src/lib/activity";
import { pauseFirm, resumeFirm, processLead, setProfile } from "../src/lib/routing/router";
import { confirmByStaff } from "../src/lib/practice/staff-confirm";
import { GET } from "../src/app/api/v1/activity/route";
import { intake } from "../src/lib/intake";
import { acceptTerms } from "./terms-helper";

const get = async (query: string, token = "dev-token") => {
  const r = await GET(new Request(`http://x/api/v1/activity?${query}`, { headers: token ? { authorization: `Bearer ${token}` } : {} }));
  return { status: r.status, body: await r.json() };
};
const PII = /FAKE Person|5550100777|person@example|SECRET-NOTE/;

test("admin only, and exactly one of lead or firm", async () => {
  assert.equal((await get("firm=x", "")).status, 401);
  assert.equal((await get("firm=x", "prc_firm")).status, 401);
  assert.equal((await get("firm=x", "dev-agent-token")).status, 403);
  assert.equal((await get("")).status, 422);
  assert.equal((await get("firm=x&lead=y")).status, 422);
});

test("a firm's and a lead's history reads old to new, with no personal data", async () => {
  const a = acceptTerms(await store.createAttorney({ firm: "FAKE Activity Firm", contactName: "x", phone: "5550100001", email: "f@example.com", states: ["FL"], cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "" }, "dev"));
  setProfile(a.id, { capacity: 99, licenseVerified: true });
  await store.updateAttorney(a.id, { states: ["FL", "GA"], notes: "SECRET-NOTE" }, "dev");
  await pauseFirm(a.id, { by: "ffc", reason: "billing", note: "SECRET-NOTE", resumeOn: "" }, "dev");
  await resumeFirm(a.id, "dev");
  const r = await intake({ name: "FAKE Person", phone: "5550100777", email: "person@example.com", consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", date: new Date().toISOString().slice(0, 10), injured: "yes", represented: "no", fault: "no", source: { url: "https://x.test/", state: "FL", practice: "car-accidents" } }, "manual", { ip: "", userAgent: "", key: "" });
  assert.ok(r.ok);
  await processLead(r.lead.id);
  const [ref] = await store.referrals(r.lead.id);
  assert.equal(ref.attorneyId, a.id);
  assert.equal(await confirmByStaff(r.lead.id, ref.id, "dev", "phone", "SECRET-NOTE"), "ok");

  const firm = await get(`firm=${a.id}`);
  assert.equal(firm.status, 200);
  const lines = firm.body.items.map((x: { title: string; change: string }) => `${x.title} | ${x.change}`).join("\n");
  assert.match(lines, /states: FL → FL,GA/);
  assert.match(lines, /ON → OFF \| Paused by FFC: Billing/);
  assert.match(lines, /OFF → ON/);
  assert.match(lines, /acknowledged \| Confirmed by phone/);
  assert.ok(firm.body.items.every((x: { at: string }, i: number, all: { at: string }[]) => !i || all[i - 1].at >= x.at), "newest first");
  assert.doesNotMatch(JSON.stringify(firm.body), PII);

  const lead = await get(`lead=${r.lead.id}`);
  assert.match(JSON.stringify(lead.body), /Lead sent to firm/);
  assert.match(JSON.stringify(lead.body), /FAKE Activity Firm/);
  assert.doesNotMatch(JSON.stringify(lead.body), PII);
});

test("terms show old and new fees; free text in a detail never gets through", () => {
  const e = (n: number, action: string, detail: Record<string, string>) => ({ id: `e${n}`, leadId: null, actor: "dev", action: action as never, detail, at: `2026-12-10T00:00:0${n}Z` });
  const items = describe([
    e(3, "practice.revoked", { reason: "John 305 555 1234", why: "call John" }),
    e(2, "billing.terms_published", { attorneyId: "f", version: "2", leadFee: "20000", signedFee: "0", monthlyFee: "0", shortNoticeReason: "John asked" }),
    e(1, "billing.terms_published", { attorneyId: "f", version: "1", leadFee: "15000", signedFee: "0", monthlyFee: "0" }),
  ], () => "Staff", () => "Firm");
  assert.equal(items[1].title, "Terms v1 → v2");
  assert.match(items[1].change, /lead fee \$150\.00 → \$200\.00/);
  assert.doesNotMatch(JSON.stringify(items), /John|305/);
});
