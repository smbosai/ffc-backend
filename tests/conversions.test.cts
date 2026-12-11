// Offline conversions: which leads go in the file, its exact format, "once only", and no personal details.
import { test } from "node:test";
import assert from "node:assert/strict";
delete process.env.FFC_LEADS_DATABASE_URL;
import { store } from "../src/lib/store";
import { intake } from "../src/lib/intake";
import { adsTime, conversions, saveConversionSettings, DEFAULT_SETTINGS } from "../src/lib/reports/conversions";
import { referralState } from "../src/lib/practice/referral-state";
import { GET, POST, PUT } from "../src/app/api/v1/reports/conversions/route";
import { acceptTerms } from "./terms-helper";

const req = (token: string, method = "GET", body?: unknown) => new Request("http://x/", { method, headers: { authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
const exportFile = async (file: string, again = false) => (await (await POST(req("dev-token", "POST", { file, again }))).json()) as { csv: string; count: number };
let n = 0;
async function lead(clicks: Record<string, string>, over: Record<string, unknown> = {}) {
  const k = ++n;
  const r = await intake({ name: `FAKE Clicker ${k}`, phone: `55503001${String(k).padStart(2, "0")}`, email: `clicker${k}@example.com`, consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", attribution: clicks,
    source: { url: "https://faultfreeclaims.com/get-started", state: "FL", city: "", practice: "", lang: "en" }, ...over }, "website", { ip: "", userAgent: "" } as never);
  assert.ok(r.ok, JSON.stringify(r));
  return r.lead;
}

test("time carries the Eastern offset, summer and winter", () => {
  assert.equal(adsTime("2026-12-10T18:00:05Z"), "2026-12-10 13:00:05-0500");
  assert.equal(adsTime("2026-07-01T04:00:00Z"), "2026-07-01 00:00:00-0400");
});

test("only consented, clicked, genuine cases; the documented columns; once only unless asked again", async () => {
  const signed = await lead({ gclid: "Cj0KCQ-signed_1" }), plain = await lead({}), braid = await lead({ gbraid: "0AAAAA-braid1" }), spam = await lead({ gclid: "Cj0KCQ-spam001" }), stop = await lead({ gclid: "Cj0KCQ-stop001" }), unproven = await lead({ gclid: "Cj0KCQ-noproof1" });
  for (const l of [signed, plain, braid, spam, stop, unproven]) await store.setStatus(l.id, "qualified", "t");
  (await store.get(spam.id))!.spamSuspect = "honeypot" as never;
  (await store.get(unproven.id))!.consentProofs = [];
  await store.record({ leadId: stop.id, actor: "t", action: "sms.opt_out", detail: {} }); // they replied STOP
  const firm = acceptTerms(await store.createAttorney({ firm: "FAKE Conv Firm", contactName: "x", phone: "", email: "", states: ["FL"], cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "" }, "t"));
  const sent = await store.refer(signed.id, firm.id, "t", { fields: null, method: "portal", note: "" });
  assert.ok(typeof sent === "object", String(sent));
  referralState(sent.id).acknowledgedAt = new Date().toISOString();
  await store.setReferralOutcome(sent.id, "signed", "practice:x");
  await store.record({ leadId: signed.id, actor: "practice:x", action: "practice.outcome", detail: { referralId: sent.id, update: "signed" } });

  const all = await conversions();
  assert.deepEqual(all.map((c) => [c.leadId === signed.id ? "signed" : c.leadId === braid.id ? "braid" : "OTHER", c.event]).sort(), [["braid", "qualified"], ["signed", "accepted"], ["signed", "qualified"], ["signed", "signed"]]);

  const first = await exportFile("gclid");
  const lines = first.csv.trim().split("\r\n");
  assert.equal(lines[0], "Google Click ID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency");
  assert.equal(first.count, 3);
  assert.match(lines[1], /^Cj0KCQ-signed_1,FFC Qualified Lead,\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}-0[45]00,,$/);
  assert.doesNotMatch(first.csv, /FAKE|55503001|@example|Conv Firm/);
  assert.equal((await exportFile("gclid")).count, 0);
  assert.equal((await exportFile("gclid", true)).count, 3);
  assert.ok((await store.activity({ leadId: signed.id }, 50)).some((e) => e.action === "conversion.exported"));

  const other = await exportFile("braid");
  assert.equal(other.csv.split("\r\n")[0], "GBRAID,WBRAID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency");
  assert.match(other.csv.split("\r\n")[1], /^0AAAAA-braid1,,FFC Qualified Lead,/);

  assert.equal((await PUT(req("dev-token", "PUT", { ...DEFAULT_SETTINGS, signed: { name: "FFC Signed Case", value: "1500" } }))).status, 200);
  assert.match((await exportFile("gclid", true)).csv, /,FFC Signed Case,[^,]+,1500,USD\r\n/);
});

test("not before the click, not after deletion on request, not once a signing is undone", async () => {
  const early = await lead({}), erasedA = await lead({ gclid: "Cj0KCQ-erased01" }), erasedB = await lead({ gclid: "Cj0KCQ-erased02" }), undone = await lead({ gclid: "Cj0KCQ-undone01" });
  await store.setStatus(early.id, "qualified", "t");
  await new Promise((r) => setTimeout(r, 5));
  const later = await lead({ gclid: "Cj0KCQ-later001" }); // the same person comes back through an ad afterwards
  (await store.get(later.id))!.duplicateOf = early.id;
  for (const l of [erasedA, erasedB, undone]) await store.setStatus(l.id, "qualified", "t");
  await store.eraseConsentPii(erasedA.id, "t");
  Object.assign((await store.get(erasedB.id))!, { erasure: { at: new Date().toISOString() } });
  await store.setStatus(undone.id, "signed", "t");
  await store.setStatus(undone.id, "qualified", "t");

  // Each of these has a good first request, ruled out by a later one from the same person.
  const heads = [];
  for (const [i, spoil] of ["erased", "stopped", "unproven"].entries()) {
    const head = await lead({ gclid: `Cj0KCQ-group00${i}` }), dup = await lead({});
    (await store.get(dup.id))!.duplicateOf = head.id;
    await store.setStatus(head.id, "qualified", "t");
    if (spoil === "erased") await store.eraseConsentPii(dup.id, "t");
    if (spoil === "stopped") await store.record({ leadId: dup.id, actor: "t", action: "sms.opt_out", detail: {} });
    if (spoil === "unproven") (await store.get(dup.id))!.consentProofs = [];
    heads.push(head.id);
  }
  assert.deepEqual((await conversions()).filter((c) => heads.includes(c.leadId)), []);

  const mine = (await conversions()).filter((c) => [early.id, erasedA.id, erasedB.id, undone.id].includes(c.leadId));
  assert.deepEqual(mine.map((c) => [c.leadId === early.id ? "early" : c.leadId === undone.id ? "undone" : "ERASED", c.event, c.beforeClick]).sort(), [["early", "qualified", true], ["undone", "qualified", false]]);
  assert.doesNotMatch((await exportFile("gclid", true)).csv, /later001|erased0/);
  const counts = (await (await GET(req("dev-token"))).json()).counts as { beforeClick: number }[];
  assert.equal(counts.reduce((n, c) => n + c.beforeClick, 0), 1);
});

test("settings cannot break the file; admins only", async () => {
  for (const bad of [{ name: "a,b", value: "" }, { name: "=cmd", value: "" }, { name: "ok", value: "-1" }, { name: "ok", value: "1,000" }, { name: "FFC Firm Accepted", value: "" }])
    assert.equal(await saveConversionSettings({ ...DEFAULT_SETTINGS, qualified: bad }, "t"), null, JSON.stringify(bad));
  assert.equal((await GET(req("dev-agent-token"))).status, 403);
  assert.equal((await POST(req("dev-agent-token", "POST", { file: "gclid" }))).status, 403);
  assert.equal((await PUT(req("dev-agent-token", "PUT", DEFAULT_SETTINGS))).status, 403);
  assert.equal((await POST(req("dev-token", "POST", { file: "all" }))).status, 422);
});
