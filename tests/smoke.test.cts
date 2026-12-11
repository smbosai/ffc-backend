// The go-live smoke test: a test lead only with the token both ways; it stays out of everything; the script's verdicts.
import { test } from "node:test";
import assert from "node:assert/strict";
delete process.env.FFC_LEADS_DATABASE_URL;
import { POST as leadsPost, GET as inbox } from "../src/app/api/v1/leads/route";
import { GET as landed } from "../src/app/api/v1/smoke/route";
import { GET as sources } from "../src/app/api/v1/reports/sources/route";
import { conversions } from "../src/lib/reports/conversions";
import { store } from "../src/lib/store";
import { isTestLead } from "../src/lib/test-lead";
import { acceptTerms } from "./terms-helper";

const TOKEN = "fake-smoke-token-0123456789-0123456789";
process.env.FFC_LEADS_INTAKE_SECRET = "fake-intake-secret";
const body = (over: Record<string, unknown> = {}) => ({ name: "Smoke Test", phone: "(555) 010-0000", accidentType: "Car Accidents", consent: true, consentVersion: "2026-12-v1", lang: "en", attribution: { gclid: "Cj0KCQ-smoke-1" }, source: { url: "", state: "FL", city: "", practice: "", lang: "en" }, ...over });
const post = async (key: string, header: string | undefined, over: Record<string, unknown>) => {
  const headers: Record<string, string> = { "x-ffc-intake-secret": "fake-intake-secret", "content-type": "application/json", "idempotency-key": key };
  if (header) headers["x-ffc-smoke"] = header;
  const res = await leadsPost(new Request("http://x/", { method: "POST", headers, body: JSON.stringify(body(over)) }));
  return (await store.get((await res.json()).id))!;
};
const ask = (key: string, token = TOKEN) => landed(new Request(`http://x/?submission=${key}`, { headers: { "x-ffc-smoke": token } }));
const staff = () => new Request("http://x/", { headers: { authorization: "Bearer dev-token" } });

test("only the token both ways makes a test lead; anything less is a real lead", async () => {
  process.env.FFC_SMOKE_TOKEN = TOKEN;
  for (const [i, [header, value]] of ([[TOKEN, undefined], [undefined, TOKEN], ["wrong", "wrong"], [TOKEN, "wrong"]] as const).entries()) {
    const l = await post(`not-a-test-0${i}`, header, { smoke: value, name: `FAKE Real ${i}`, phone: `555010910${i}` });
    assert.deepEqual([isTestLead(l), l.status], [false, "new"]);
  }
  process.env.FFC_SMOKE_TOKEN = "short";
  assert.equal(isTestLead(await post("not-a-test-short", "short", { smoke: "short", phone: "5550109200" })), false);
  assert.equal((await ask("smoke-abcdefgh1", "short")).status, 404);
  process.env.FFC_SMOKE_TOKEN = TOKEN;
  // A campaign field cannot fake the mark.
  assert.equal(isTestLead(await post("not-a-test-utm", undefined, { attribution: { ffc_test: "yes" }, source: { ffc_test: "yes", url: "", state: "FL", lang: "en" }, phone: "5550109300" })), false);
});

test("a test lead is closed, flagged, kept out of reports, exports, duplicates and firms, shown only in the inbox", async () => {
  process.env.FFC_SMOKE_TOKEN = TOKEN;
  const before = (await (await sources(staff())).json()).tables.State.reduce((n: number, r: { leads: number }) => n + r.leads, 0);
  const l = await post("smoke-run-00000001", TOKEN, { smoke: TOKEN, company_website: "bot", elapsedMs: 1 });
  assert.deepEqual([isTestLead(l), l.status, l.spamSuspect], [true, "closed_lost", ""]);
  assert.deepEqual(await store.clickIds(l.id), {});
  assert.ok(!(await store.list({})).some((x) => x.id === l.id));
  assert.ok((await (await inbox(staff())).json()).leads.some((x: { id: string }) => x.id === l.id));
  assert.equal((await (await sources(staff())).json()).tables.State.reduce((n: number, r: { leads: number }) => n + r.leads, 0), before);
  assert.ok(!(await conversions()).some((c) => c.leadId === l.id));
  const firm = acceptTerms(await store.createAttorney({ firm: "FAKE Smoke Firm", contactName: "x", phone: "", email: "", states: ["FL"], cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "" }, "t"));
  await store.setStatus(l.id, "qualified", "t");
  assert.equal(await store.refer(l.id, firm.id, "t", { fields: null, method: "portal", note: "" }), "test_lead");
  await store.setStatus(l.id, "closed_lost", "t");
  // A second run does not link to the first, and a real person on that number is not linked to a test.
  const again = await post("smoke-run-00000002", TOKEN, { smoke: TOKEN });
  const real = await post("real-person-0001", undefined, { name: "Smoke Test", phone: "(555) 010-0000" });
  assert.deepEqual([again.duplicateOf, real.duplicateOf, real.relatedTo], [undefined, undefined, undefined]);

  assert.deepEqual(Object.keys(await (await ask("smoke-run-00000001")).json()).sort(), ["found", "ok", "receivedAt", "status"]);
  assert.equal((await (await ask("real-person-0001")).json()).found, false);
  assert.equal((await ask("smoke-run-00000001", "wrong")).status, 404);
});

test("the script: PASS when it lands, FAIL when it only reached the mailbox, no secrets printed", async () => {
  const { smoke } = await import("../scripts/smoke.mjs");
  const env = { FFC_SMOKE_SITE_URL: "https://site.test/", FFC_SMOKE_APP_URL: "https://app.test", FFC_SMOKE_TOKEN: TOKEN };
  const run = async (found: boolean, healthStatus = 200) => {
    const lines: string[] = [], urls: string[] = [];
    const fetchImpl = async (url: string, init?: RequestInit) => {
      urls.push(url);
      if (url.endsWith("/health")) return Response.json({ ok: healthStatus === 200 }, { status: healthStatus });
      if (url.endsWith("/api/lead")) { assert.equal(JSON.parse(String(init!.body)).smoke, TOKEN); return Response.json({ ok: true }); }
      return Response.json(found ? { ok: true, found: true, status: "closed_lost" } : { ok: true, found: false });
    };
    const code = await smoke(env, { fetchImpl: fetchImpl as typeof fetch, log: (l: string) => lines.push(l), sleep: async () => {} });
    assert.ok(!lines.join("\n").includes(TOKEN));
    assert.ok(!urls.join(" ").includes(TOKEN));
    return { code, lines };
  };
  assert.deepEqual((await run(true)).code, 0);
  const lost = await run(false);
  assert.equal(lost.code, 1);
  assert.ok(lost.lines.some((l) => l.startsWith("FAIL  the lead is in the leads app")));
  assert.equal((await run(true, 503)).code, 1);
  assert.ok((await run(true, 404)).lines.some((l) => l.startsWith("SKIP")));
  assert.equal(await smoke({ ...env, FFC_SMOKE_APP_URL: "http://app.test" }, { log: () => {} }), 1);
});
