// CallRail webhook: signature, freshness, once per call, what is kept, matching, and what the reports count.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
delete process.env.FFC_LEADS_DATABASE_URL;
import { POST } from "../src/app/api/v1/webhooks/callrail/route";
import { GET, PUT } from "../src/app/api/v1/calls/route";
import { GET as sources } from "../src/app/api/v1/reports/sources/route";
import { allCalls, callerHash, channelFor, fresh, trackingNumbers } from "../src/lib/calls";
import { caseFacts } from "../src/lib/reports/sources";
import { intake } from "../src/lib/intake";
import { store } from "../src/lib/store";

const KEY = "fake-signing-key-for-tests";
const fixture = () => ({ ...JSON.parse(readFileSync("tests/fixtures/callrail-post-call.json", "utf8")), start_time: new Date(Date.now() - 200_000).toISOString(), timestamp: new Date().toISOString() });
const send = (body: unknown, { key = KEY, raw = JSON.stringify(body) } = {}) =>
  POST(new Request("http://x/", { method: "POST", headers: { "signature-256": createHmac("sha256", key).update(raw).digest("base64") }, body: raw }));
const staff = (token: string, method = "GET", body?: unknown) => new Request("http://x/", { method, headers: { authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });

test("refuses without a key, a good signature and a fresh timestamp", async () => {
  delete process.env.FFC_CALLRAIL_SIGNING_KEY;
  assert.equal((await send(fixture())).status, 503);
  process.env.FFC_CALLRAIL_SIGNING_KEY = KEY;
  assert.equal((await send(fixture(), { key: "wrong" })).status, 401);
  assert.equal((await POST(new Request("http://x/", { method: "POST", body: JSON.stringify(fixture()) }))).status, 401);
  for (const timestamp of [undefined, "yesterday", new Date(Date.now() - 25 * 3_600_000).toISOString(), new Date(Date.now() + 3_600_000).toISOString()])
    assert.equal((await send({ ...fixture(), timestamp })).status, 401, String(timestamp));
  assert.equal((await send(null, { raw: "not json" })).status, 422);
  assert.equal((await send({ ...fixture(), id: "" })).status, 422);
  assert.equal((await allCalls()).length, 0);
  assert.ok(fresh(new Date(Date.now() - 3_600_000).toISOString()));
});

test("one record per call; no name, full number, recording, transcript, keywords or click id kept", async () => {
  const body = { ...fixture(), gclid: "Cj0KCQ-call-FAKE" };
  assert.deepEqual(await (await send(body)).json(), { ok: true, result: "saved" });
  assert.deepEqual(await (await send(body)).json(), { ok: true, result: "duplicate" });
  assert.deepEqual(await (await send({ ...fixture(), id: "OUT1", direction: "outbound" })).json(), { ok: true, result: "ignored" });
  const [one, ...more] = await allCalls();
  assert.equal(more.length, 0);
  assert.deepEqual([one.channel, one.last4, one.seconds], ["lsa", "7777", 184]);
  assert.doesNotMatch(JSON.stringify(one), /5550107777|FAKE Caller|transcript|recording|car accident|Cj0KCQ/);
});

test("tracking-number table first, then the payload", async () => {
  assert.equal(channelFor({ source_name: "Google AdWords", utm_medium: "cpc" }, []), "google_ads");
  assert.equal(channelFor({ source_name: "Google My Business" }, []), "gbp");
  assert.equal(channelFor({ source: "Google Organic" }, []), "organic");
  assert.equal(channelFor({ source_name: "Radio" }, []), "other");
  assert.equal((await PUT(staff("dev-agent-token", "PUT", { numbers: [] }))).status, 403);
  assert.equal((await PUT(staff("dev-token", "PUT", { numbers: [{ number: "123", channel: "lsa" }] }))).status, 422);
  assert.equal((await PUT(staff("dev-token", "PUT", { numbers: [{ number: "(555) 010-7001", channel: "gbp" }] }))).status, 200);
  assert.equal(channelFor({ tracking_phone_number: "+15550107001", source_name: "Google Local Services" }, await trackingNumbers()), "gbp");
});

test("unmatched until the person is a lead; then the call is their first touch in the reports", async () => {
  const unmatched = async () => (await (await GET(staff("dev-agent-token"))).json()).unmatched as { last4: string }[];
  assert.deepEqual((await unmatched()).map((c) => c.last4), ["7777"]);
  const r = await intake({ name: "FAKE Caller", phone: "(555) 010-7777", consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents",
    source: { url: "", state: "FL", city: "", practice: "", lang: "en" } }, "manual", { ip: "", userAgent: "" } as never);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(await unmatched(), []);
  const report = await (await sources(staff("dev-token"))).json();
  assert.equal(report.tables.Channel.find((x: { key: string }) => x.key === "Local Services calls")?.leads, 1);
  assert.deepEqual(report.calls, [{ channel: "lsa", calls: 1, matched: 1 }]);
  const lsa = report.costs.find((c: { channel: string }) => c.channel === "lsa");
  assert.deepEqual([lsa.calls, lsa.leads, lsa.spendCents], [1, 1, null]);

  await send({ ...fixture(), id: "CAL2" });
  assert.ok((await store.audit(r.lead.id)).some((e) => e.action === "call.matched" && e.detail.channel === "lsa"));
  await store.eraseConsentPii(r.lead.id, "t");
  assert.ok((await allCalls()).every((c) => !c.last4 && !c.callerHash));
  assert.equal((await allCalls()).length, 2);
});

test("a call is first touch for a typed-in lead only up to a day after; for a website lead only before", () => {
  const at = Date.parse("2026-11-10T12:00:00Z"), call = { id: "w", at: new Date(at).toISOString(), channel: "lsa" as const, trackingNumber: "", campaign: "", answered: true, seconds: 1, callerHash: callerHash("5550108888"), last4: "8888" };
  const used = (channel: string, madeAfterCallHours: number) => caseFacts([{ referrals: [], lead: { id: "l", duplicateOf: "", spamSuspect: "", status: "new", phone: "5550108888", createdAt: new Date(at + madeAfterCallHours * 3_600_000).toISOString(), source: { channel, utm: {} } } as never }], [call])[0].call !== null;
  assert.deepEqual([used("manual", 2), used("manual", -23), used("manual", -25), used("website", 2), used("website", -1)], [true, true, false, true, false]);
});
