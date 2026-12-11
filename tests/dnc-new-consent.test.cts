import { acceptTerms } from "./terms-helper";
import test from "node:test";
import assert from "node:assert/strict";

process.env.FFC_SAMPLE_DATA = "1";

import { POST as lift } from "../src/app/api/v1/leads/[id]/dnc/route";
import { readdirSync, readFileSync } from "node:fs";
import { ipHash, ipKey } from "../src/lib/consent-proof";
import { deleteOnRequest } from "../src/lib/deletion";
import { processLead, setProfile } from "../src/lib/routing/router";
import { store } from "../src/lib/store";
import { parseIntake } from "../src/lib/validate";
import type { Lead } from "../src/lib/types";

const wait = () => new Promise((r) => setTimeout(r, 5));
async function make(phone: string, o: Record<string, unknown> = {}, channel: Lead["source"]["channel"] = "website") {
  await wait();
  const p = parseIntake({ name: "FAKE Again Person", phone, consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", injured: "yes", represented: "no", fault: "no", date: new Date().toISOString().slice(0, 10), source: { state: "SC", practice: "car-accidents" }, ...o });
  assert.ok(p.ok);
  return store.create(p.value, channel, { ip: "", userAgent: "" });
}
const stop = async (l: Lead) => { await wait(); await store.record({ leadId: l.id, actor: "t", action: "sms.opt_out", detail: { channel: "chat" } }); };
const post = (id: string, body: unknown, token = "dev-token") => lift(new Request("http://x/", { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
const GOOD = { reason: "new_consent", confirm: true };

test("a new request after a stop is saved and held, and routes once staff lift the stop", async () => {
  const f = await acceptTerms(await store.createAttorney({ firm: "FAKE Again Firm", contactName: "", phone: "", email: "", states: ["SC"], cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "" }, "t"));
  setProfile(f.id, { capacity: 50, licenseVerified: true });
  const first = await make("5550177001");
  await stop(first);
  assert.equal((await store.get(first.id))!.newAfterStop, undefined, "the lead that asked to stop is just stopped");
  assert.equal((await post(first.id, GOOD)).status, 409);

  const again = await make("(555) 017-7001");
  const held = (await store.get(again.id))!;
  assert.ok(held.doNotContact && held.newAfterStop);
  assert.equal((await processLead(again.id))!.queue, "asked_to_stop_before");
  assert.equal((await store.referrals(again.id)).length, 0);
  assert.equal((await post(again.id, GOOD, "")).status, 401);
  assert.equal((await post(again.id, { reason: "because", confirm: true })).status, 422);

  assert.equal((await post(again.id, GOOD)).status, 200);
  const cleared = (await store.get(again.id))!;
  assert.deepEqual([cleared.doNotContact, cleared.newAfterStop, cleared.duplicateOf], [false, undefined, undefined]);
  assert.ok((await store.audit(again.id)).some((e) => e.action === "dnc.cleared" && e.detail.reason === "new_consent"));
  const { reprocess } = await import("../src/lib/routing/router");
  assert.equal((await reprocess(again.id))!.attorneyId, f.id);
  await stop(cleared); // a later stop stands again
  assert.equal(await store.isDoNotContact("5550177001"), true);
});

test("the same after a deletion request; a staff-typed request needs an admin; spam cannot lift a stop", async () => {
  const gone = await make("5550177002");
  await deleteOnRequest(gone.id, "admin-1", { requestedBy: "person", channel: "phone", verification: "callback", note: "", neverContact: true });
  assert.ok((await store.get((await make("5550177002")).id))!.newAfterStop);
  const typed = await make("5550177002", {}, "manual");
  assert.ok((await store.get(typed.id))!.newAfterStop);
  assert.deepEqual([(await post(typed.id, GOOD, "dev-agent-token")).status, await store.isDoNotContact("5550177002")], [403, true]);
  assert.equal((await post(typed.id, GOOD)).status, 200);
  assert.ok((await store.audit(typed.id)).some((e) => e.action === "dnc.cleared" && e.detail.consent === "none"));
  assert.equal((await store.get((await make("5550177002", { spam_suspect: true })).id))!.newAfterStop, undefined);
});

test("an agent may lift a stop when the new request has its own consent record", async () => {
  await stop(await make("5550177003"));
  const again = await make("5550177003");
  assert.equal((await post(again.id, GOOD, "dev-agent-token")).status, 200);
  assert.ok((await store.audit(again.id)).some((e) => e.action === "dnc.cleared" && e.detail.consent === again.consentProofs![0].hash));
});

test("rate-limit keys never hold an address, with or without the server key", (t) => {
  const ip = "203.0.113.77";
  assert.equal(ipKey(ip), ipHash(ip).slice(0, 32));
  process.env.FFC_LEADS_DATABASE_URL = "postgres://fake"; // no key, no sample key
  t.after(() => { delete process.env.FFC_LEADS_DATABASE_URL; });
  assert.match(ipKey(ip), /^[0-9a-f]{32}$/);
  assert.equal(ipKey(ip), ipKey(ip));
  assert.notEqual(ipKey(ip), ipKey("203.0.113.78"));
  for (const f of readdirSync("src", { recursive: true }) as string[])
    if (/\.ts$/.test(f)) assert.doesNotMatch(readFileSync(`src/${f}`, "utf8"), /allow\(`[^`]*\$\{(clientMeta\(req\)\.)?ip[ |}]/, f);
});
