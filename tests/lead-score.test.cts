// Lead score v1: what moves it, what must not, the call order, and the calibration report.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
delete process.env.FFC_LEADS_DATABASE_URL;
import { store } from "../src/lib/store";
import { chatTurn } from "../src/lib/qualifier/chat-session";
import { parseIntake } from "../src/lib/validate";
import { GET as report } from "../src/app/api/v1/reports/score/route";
import { calibration } from "../src/lib/value/calibration";
import { callbackOrder, leadScore } from "../src/lib/value/lead-score";
import { processLead, routingRecords, WAITING } from "../src/lib/routing/router";
import { warmCalls } from "../src/lib/routing/warm-calls";
import { WEIGHTS } from "../src/lib/value/score-config";
import type { Lead, Referral } from "../src/lib/types";

const NOW = new Date("2026-12-10T12:00:00Z");
const lead = (o: Partial<Lead> = {}, minutesAgo = 1, practice = "car-accidents") => ({
  id: randomUUID(), createdAt: new Date(NOW.getTime() - minutesAgo * 60_000).toISOString(), status: "new", name: "FAKE", phone: "8645550142", email: "", language: "en", city: "",
  accidentType: "Car Accidents", state: "GA", accidentDate: "2026-12-08", accidentWhen: "", where: "", description: "", injured: "yes", treatment: "yes", fault: "no", represented: "no",
  otherPartyType: "person", otherPartyCompany: "", spamSuspect: "", source: { practice, lang: "en", url: "", state: "GA", city: "", utm: {} }, ...o,
}) as unknown as Lead;
const score = (o: Partial<Lead> = {}) => leadScore(lead(o), NOW).score;

test("each input moves the score the expected way and it stays within 0-100", () => {
  const base = score();
  assert.ok(score({ otherPartyType: "company" }) > base);
  assert.ok(score({ email: "a@example.com" }) > base);
  assert.ok(score({ chatEngaged: true }) > base);
  for (const worse of [{ treatment: "no" }, { injured: "no" }, { accidentDate: "2026-03-01" }, { accidentDate: "2020-01-01" }, { phone: "5550100" }, { spamSuspect: "honeypot" }] as unknown as Partial<Lead>[])
    assert.ok(score(worse) < base, JSON.stringify(worse));
  assert.equal(score({ represented: "yes" }), 0);
  assert.ok(base <= 100 && score({ injured: "no", spamSuspect: "honeypot", phone: "1" } as unknown as Partial<Lead>) === 0);
  assert.ok(leadScore(lead(), NOW).drivers.length <= 4);
  assert.ok(Object.values(WEIGHTS).every(Number.isInteger));
});

test("the fault answer does not move the score, in any state", () => {
  for (const state of ["GA", "AL", "NC", "LA"]) {
    const seen = ["", "no", "partly", "partly_me", "mostly_me", "other_side_mostly", "not_sure"].map((fault) => score({ state, fault } as Partial<Lead>));
    assert.equal(new Set(seen).size, 1, `${state}: ${seen}`);
  }
});

test("name, language, city and which valid number it is cannot change the score", () => {
  assert.deepEqual(leadScore(lead(), NOW).score, leadScore(lead({ name: "Otro Nombre", language: "es", city: "Miami", phone: "7875550199" }), NOW).score);
});

test("next to call: long wait, then deadline, then score x value tier", () => {
  const strongSmall = lead({}, 2), weakBig = lead({ injured: "no", otherPartyType: "company", accidentDate: "2026-03-01" }, 3), strongBig = lead({ otherPartyType: "company" }, 1);
  const urgent = lead({ state: "TN", accidentDate: "2026-01-10" }, 1), waiting = lead({ injured: "no" }, 45);
  assert.deepEqual(callbackOrder([weakBig, strongSmall, strongBig, urgent, waiting], NOW).map((l) => l.id), [waiting, urgent, strongBig, strongSmall, weakBig].map((l) => l.id));
});

test("Warm calls use the same order: the stronger lead of the same age is called first", async () => {
  const held = async (phone: string, o: Record<string, unknown>) => {
    const p = parseIntake({ name: `FAKE Warm ${phone}`, phone, consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", date: new Date().toISOString().slice(0, 10), injured: "yes", represented: "no", fault: "no", source: { practice: "car-accidents", state: "SC", lang: "en" }, ...o });
    assert.ok(p.ok);
    return store.create(p.value, "website", { ip: "", userAgent: "" });
  };
  const weak = await held("(864) 555-0171", { injured: "no" }), strong = await held("(864) 555-0172", { treatment: "yes", email: "s@example.com" });
  // Put both on hold the way a closed firm would.
  for (const l of [weak, strong]) {
    await processLead(l.id);
    await store.setStatus(l.id, "qualified", "dev"); // only a Qualified or Contacted lead is ever held
    Object.assign(routingRecords().find((r) => r.leadId === l.id)!, { queue: WAITING, retryAt: new Date(Date.now() + 3600_000).toISOString(), retryTz: "America/New_York" });
  }
  const order = (await warmCalls()).map((x) => x.leadId).filter((id) => id === weak.id || id === strong.id);
  assert.deepEqual(order, [strong.id, weak.id]);
});

test("using the chat is recorded once and counts", async () => {
  const key = randomUUID();
  const p = parseIntake({ name: "Zed Testperson", phone: "(864) 555-0143", consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", source: { practice: "car-accidents", lang: "en" } });
  assert.ok(p.ok);
  const l = await store.create(p.value, "website", { ip: "", userAgent: "", key });
  await chatTurn(key, "en", {});
  assert.equal((await store.get(l.id))!.chatEngaged, false, "opening the chat is not using it");
  await chatTurn(key, "en", { choice: "no" });
  await chatTurn(key, "en", { choice: "yes" });
  assert.equal((await store.get(l.id))!.chatEngaged, true);
  assert.equal((await store.audit(l.id)).filter((e) => e.action === "chat.engaged").length, 1);
});

test("calibration counts only leads sent to a firm, by band; the route returns counts and needs staff", async () => {
  const ref = (outcome: string) => [{ outcome } as Referral];
  const strong = () => lead({ otherPartyType: "company", email: "a@example.com" });
  const r = calibration([
    { lead: { ...strong(), status: "signed" }, referrals: ref("sent") }, { lead: strong(), referrals: ref("declined") }, { lead: strong(), referrals: ref("sent") },
    { lead: lead({ injured: "no", fault: "mostly_me" }), referrals: ref("no_response") }, { lead: strong(), referrals: [] },
  ], NOW);
  assert.deepEqual(r.bands.at(-1), { band: "75-100", leads: 3, signed: 1, notSigned: 1, open: 1, signedRate: 50, ownFault: { leads: 0, signed: 0, notSigned: 0 } });
  assert.deepEqual(r.bands.map((b) => b.ownFault.notSigned).reduce((n, x) => n + x, 0), 1);
  assert.equal(r.bands.reduce((n, b) => n + b.leads, 0), 4);
  assert.equal((await report(new Request("http://x/"))).status, 401);
  const res = await report(new Request("http://x/", { headers: { authorization: "Bearer dev-token" } }));
  assert.equal(res.status, 200);
  assert.doesNotMatch(await res.text(), /Zed|864|leadId/);
});
