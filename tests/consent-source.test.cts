import test from "node:test";
import assert from "node:assert/strict";

process.env.FFC_SAMPLE_DATA = "1";
process.env.FFC_LEADS_INTAKE_SECRET = "local-test-secret";

import { canonical, ipHash, piiMatches, seal, uaFamily, verifyProofs } from "../src/lib/consent-proof";
import { marketingChannel, sourceReport } from "../src/lib/reports/sources";
import { GET as certificate } from "../src/app/api/v1/leads/[id]/consent/route";
import { GET as sources } from "../src/app/api/v1/reports/sources/route";
import { GET as retention } from "../src/app/api/v1/cron/retention/route";
import { assertHashSaltSet } from "../src/lib/mode";
import { consentText } from "../src/lib/consent";
import { store } from "../src/lib/store";
import { parseAnswers, parseIntake } from "../src/lib/validate";
import type { Lead } from "../src/lib/types";

const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
let n = 0;
async function make(o: Record<string, unknown> = {}, channel: Lead["source"]["channel"] = "website") {
  n++;
  const p = parseIntake({ name: `FAKE Proof ${n}`, phone: `555018${1000 + n}`, consent: true, consentVersion: "2026-12-v1", consentText: consentText("2026-12-v1", "en"), lang: "en", accidentType: "Car Accidents", source: { url: "/south-carolina", state: "SC", practice: "car-accidents" }, ...o });
  assert.ok(p.ok);
  return store.create(p.value, channel, { ip: "203.0.113.9", userAgent: UA, key: `proof-key-${n}` });
}
const staff = (url = "http://x/") => new Request(url, { headers: { authorization: "Bearer dev-token" } });

test("a consent record is sealed, keeps no raw IP, and any change to it shows", async () => {
  const l = await make({ formId: "mini", consentPage: "/south-carolina?gclid=abc" });
  const [p] = l.consentProofs!;
  assert.equal(p.hash.length, 64);
  assert.equal(seal(p.record).hash, p.hash);
  assert.equal(canonical({ b: 1, a: [{ d: 2, c: 3 }] }), '{"a":[{"c":3,"d":2}],"b":1}');
  assert.deepEqual([p.record.formId, p.record.pageUrl, p.record.websiteTextMatches, p.record.userAgentFamily], ["mini", "/south-carolina", true, "Safari on iOS"]);
  assert.equal(p.record.ipHash.length, 64);
  assert.doesNotMatch(JSON.stringify(l), /203\.0\.113\.9/);
  assert.equal(verifyProofs(l, await store.audit(l.id)), "ok");
  const edited = { ...l, consentProofs: [{ ...p, record: { ...p.record, consentText: "something else" } }] };
  assert.equal(verifyProofs(edited, await store.audit(l.id)), "mismatch");
  // Re-sealing the edited record still fails: the audit log holds the first seal.
  assert.equal(verifyProofs({ ...l, consentProofs: [seal(edited.consentProofs[0].record)] }, await store.audit(l.id)), "mismatch");
  assert.equal(verifyProofs({ ...l, consentProofs: [] }, await store.audit(l.id)), "mismatch");
  assert.equal(uaFamily(""), "");
});

test("later answers are chained; phone and staff entries carry no address or browser", async () => {
  const l = await make();
  await store.completeIntake(`proof-key-${n}`, parseAnswers({ injured: "yes", desc: "FAKE story" }), "chat");
  const now = (await store.get(l.id))!;
  assert.equal(now.consentProofs!.length, 2);
  assert.deepEqual([now.consentProofs![1].record.formId, now.consentProofs![1].record.previous], ["chat", now.consentProofs![0].hash]);
  assert.deepEqual(now.consentProofs![1].record.answers, { injured: "yes" });
  assert.deepEqual(now.consentProofs![1].pii, { description: "FAKE story" });
  await store.completeIntake(`proof-key-${n}`, parseAnswers({}), "chat"); // nothing said, nothing recorded
  assert.equal((await store.get(l.id))!.consentProofs!.length, 2);
  assert.equal(verifyProofs(now, await store.audit(l.id)), "ok");

  const call = await make({ consentVersion: "phone-draft-1" }, "phone_agent");
  const r = call.consentProofs![0].record;
  assert.deepEqual([r.formId, r.ipHash, r.userAgentFamily, r.pageUrl], ["phone-call", "", "", ""]);
  assert.equal(r.consentText, consentText("phone-draft-1", "en"));
});

test("the certificate is staff only and audited", async () => {
  const l = await make();
  const ctx = { params: Promise.resolve({ id: l.id }) };
  assert.equal((await certificate(new Request("http://x/"), ctx)).status, 401);
  const body = await (await certificate(staff(), ctx)).json();
  assert.equal(body.check, "ok");
  assert.ok((await store.audit(l.id)).some((e) => e.action === "lead.viewed" && e.detail.what === "consent_certificate"));
});

test("click ids are not on the lead; presence gives the channel", async () => {
  const l = await make({ source: { url: "/x", state: "SC", practice: "car-accidents", gclid: "SECRET-CLICK-form" }, attribution: { landing: "/car-accidents?email=a@b.co", referrer: "www.google.com", device: "mobile", fbclid: "SECRET-CLICK-fb", gbraid: "<script>" } });
  assert.deepEqual(l.source.utm, { gclid: "yes", fbclid: "yes", landing_page: "/car-accidents", referrer_domain: "www.google.com", device: "mobile" });
  assert.deepEqual(await store.clickIds(l.id), { gclid: "SECRET-CLICK-form", fbclid: "SECRET-CLICK-fb" });
  const staffView = JSON.stringify([await store.get(l.id), await store.list({}), await store.audit(l.id), (await (await certificate(staff(), { params: Promise.resolve({ id: l.id }) })).json())]);
  assert.doesNotMatch(staffView, /SECRET-CLICK/);
  assert.deepEqual(await store.clickIds((await make({ source: { state: "SC", gclid: "SECRET-CLICK-call" }, consentVersion: "phone-draft-1" }, "phone_agent")).id), {});
  const ch = async (utm: Record<string, unknown>) => marketingChannel(await make({ attribution: { landing: "/", ...utm } }));
  assert.equal(await ch({ wbraid: "SECRET-CLICK-w" }), "Paid search");
  assert.equal(await ch({ referrer: "google.com" }), "Organic search");
  assert.equal(await ch({ fbclid: "SECRET-CLICK-fb2" }), "Social");
  assert.equal(await ch({ utm_medium: "paid_social", utm_source: "facebook" }), "Paid social");
  assert.equal(await ch({ referrer: "att.com" }), "Referral site");
  assert.equal(await ch({}), "Direct");
  assert.equal(marketingChannel(await make()), "Not recorded");
});

test("the report counts one case per person, skips spam, and hides money from non-admins", async () => {
  const a = await make({ attribution: { landing: "/report-page" } });
  const again = { ...a, id: "dup", duplicateOf: a.id, source: { ...a.source, utm: { landing_page: "/other" } } };
  const ref = { id: "r", leadId: "dup", attorneyId: "f", firm: "F", sentAt: a.createdAt, sentBy: "t", outcome: "signed", acknowledged: true, revoked: false, billedCents: 12500 } as never;
  const spam = { ...a, id: "s", spamSuspect: "honeypot" } as Lead;
  const rows = [{ lead: a, referrals: [] }, { lead: again, referrals: [ref] }, { lead: spam, referrals: [] }];
  assert.deepEqual(sourceReport(rows, true)["Landing page"], [{ key: "/report-page", leads: 1, qualified: 1, acknowledged: 1, signed: 1, revenueCents: 12500 }]);
  assert.equal(sourceReport(rows, false)["Landing page"][0].revenueCents, null);
  const body = await (await sources(staff())).json();
  assert.equal(body.money, true);
  assert.doesNotMatch(JSON.stringify(body), /FAKE Proof|555018/);
});

test("click ids are removed after 90 days, only by a caller with the cron secret", async () => {
  const l = await make({ attribution: { landing: "/", gclid: "SECRET-CLICK-old" } });
  assert.equal(await store.purgeClickIds(), 0, "nothing is old yet");
  assert.ok(await store.purgeClickIds(Date.now() + 91 * 86_400_000) >= 1);
  assert.deepEqual(await store.clickIds(l.id), {});
  assert.equal((await retention(new Request("http://x/"))).status, 401);
  process.env.CRON_SECRET = "fake-cron-secret";
  const res = await retention(new Request("http://x/", { headers: { authorization: "Bearer fake-cron-secret" } }));
  delete process.env.CRON_SECRET;
  assert.deepEqual(await res.json(), { ok: true, purgedClickIds: 0, calls: { forgotten: 0, deleted: 0 } });
});

test("personal details can be erased and the record still verifies and matches them", async () => {
  const l = await make({ email: "Erase.Me@example.com", desc: "FAKE private story" });
  const before = l.consentProofs![0];
  assert.doesNotMatch(JSON.stringify(before.record), /FAKE Proof|555018|example\.com|private story/i);
  const altered = { ...l, consentProofs: [{ ...before, pii: { ...before.pii, phone: "5550000000" } }] };
  assert.equal(verifyProofs(altered, await store.audit(l.id)), "mismatch");
  const phone = before.pii!.phone;
  assert.equal(await store.eraseConsentPii(l.id, "t"), true);
  const after = (await store.get(l.id))!;
  assert.equal(after.consentProofs![0].pii, undefined);
  assert.equal(verifyProofs(after, await store.audit(l.id)), "ok");
  assert.ok(piiMatches(after.consentProofs![0], "email", " erase.me@EXAMPLE.com "));
  assert.ok(piiMatches(after.consentProofs![0], "phone", phone));
  assert.ok(!piiMatches(after.consentProofs![0], "phone", "5550000000"));
});

function asProduction(t: { after: (f: () => void) => void }, extra: Record<string, string> = {}) {
  const env = process.env as Record<string, string | undefined>;
  const was = { ...env };
  Object.assign(env, { NODE_ENV: "production", ...extra });
  t.after(() => { for (const k of ["NODE_ENV", ...Object.keys(extra)]) if (was[k] === undefined) delete env[k]; else env[k] = was[k]; });
}

test("a real deploy refuses to build without FFC_IP_HASH_SALT", (t) => {
  asProduction(t, { VERCEL_ENV: "production" });
  assert.throws(assertHashSaltSet, /FFC_IP_HASH_SALT/);
  process.env.FFC_IP_HASH_SALT = "fake-salt";
  assert.doesNotThrow(assertHashSaltSet);
  delete process.env.FFC_IP_HASH_SALT;
  delete process.env.VERCEL_ENV;
  assert.doesNotThrow(assertHashSaltSet, "a local build with no database still works");
  process.env.FFC_LEADS_DATABASE_URL = "postgres://fake";
  assert.throws(assertHashSaltSet);
  delete process.env.FFC_LEADS_DATABASE_URL;
});

test("if the key is missing at runtime the lead is still saved, marked, and the log has no PII", async (t) => {
  asProduction(t);
  const logged: string[] = [];
  t.mock.method(console, "error", (m: string) => logged.push(m));
  const l = await make({ email: "nokey@example.com" });
  const p = l.consentProofs![0];
  assert.deepEqual([p.record.ipHash, p.record.ipNote, p.record.piiHashes, p.record.piiNote], ["", "ip not recorded", {}, "pii not hashed"]);
  assert.equal(p.pii!.email, "nokey@example.com"); // raw values stay in the erasable part only
  assert.doesNotMatch(JSON.stringify(p.record), /FAKE Proof|555018|nokey/);
  assert.equal(verifyProofs(l, await store.audit(l.id)), "ok");
  assert.ok(!piiMatches(p, "email", "nokey@example.com"));
  assert.equal(ipHash("203.0.113.9"), "");
  assert.match(logged.join(), /FFC_IP_HASH_SALT/);
  assert.doesNotMatch(logged.join(), /FAKE Proof|555018|nokey|203\.0/);
});

test("a database without the key never gets the sample key, even on a development server", (t) => {
  assert.equal(ipHash("203.0.113.9").length, 64); // fake data on a development server
  process.env.FFC_LEADS_DATABASE_URL = "postgres://fake";
  t.after(() => { delete process.env.FFC_LEADS_DATABASE_URL; });
  assert.equal(ipHash("203.0.113.9"), "");
});
