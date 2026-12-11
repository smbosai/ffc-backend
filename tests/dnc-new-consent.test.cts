import { acceptTerms } from "./terms-helper";
import test from "node:test";
import assert from "node:assert/strict";

process.env.FFC_SAMPLE_DATA = "1";

import { POST as lift } from "../src/app/api/v1/leads/[id]/dnc/route";
import { readdirSync, readFileSync } from "node:fs";
import { describe } from "../src/lib/activity";
import { ipHash, rateKey } from "../src/lib/consent-proof";
import { intake } from "../src/lib/intake";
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
const GOOD = { verification: "inbound_call", confirm: true };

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
  // A fresh form with its own consent record is not enough by itself.
  assert.equal((await post(again.id, { reason: "new_consent", confirm: true })).status, 422);
  assert.equal((await post(again.id, { verification: "web_form", confirm: true })).status, 422);
  assert.equal((await post(again.id, { verification: "spoke_confirmed", confirm: true })).status, 422, "that one needs a note");
  assert.equal(await store.isDoNotContact("5550177001"), true);

  assert.equal((await post(again.id, GOOD)).status, 200);
  const cleared = (await store.get(again.id))!;
  assert.deepEqual([cleared.doNotContact, cleared.newAfterStop, cleared.duplicateOf], [false, undefined, undefined]);
  assert.ok((await store.audit(again.id)).some((e) => e.action === "dnc.cleared" && e.detail.verification === "inbound_call"));
  const { reprocess } = await import("../src/lib/routing/router");
  assert.equal((await reprocess(again.id))!.attorneyId, f.id);
  await stop(cleared); // a later stop stands again
  assert.equal(await store.isDoNotContact("5550177001"), true);
});

test("the same after a deletion request; a staff-typed request is held too; spam cannot lift a stop", async () => {
  const gone = await make("5550177002");
  await deleteOnRequest(gone.id, "admin-1", { requestedBy: "person", channel: "phone", verification: "callback", note: "", neverContact: true });
  assert.ok((await store.get((await make("5550177002")).id))!.newAfterStop);
  const typed = await make("5550177002", {}, "manual");
  assert.ok((await store.get(typed.id))!.newAfterStop);
  assert.equal((await post(typed.id, { verification: "spoke_confirmed", note: "FAKE answered our questions", confirm: true }, "dev-agent-token")).status, 200);
  assert.ok((await store.audit(typed.id)).some((e) => e.action === "dnc.cleared" && e.detail.verification === "spoke_confirmed"));
  assert.doesNotMatch(JSON.stringify(await store.audit(typed.id)), /answered our questions/);
  assert.ok((await store.notes(typed.id)).some((n) => n.body.includes("answered our questions")));
  assert.equal((await store.get((await make("5550177002", { spam_suspect: true })).id))!.newAfterStop, undefined);
});

test("rate-limit keys never hold an address, with or without the server key", (t) => {
  const ip = "203.0.113.77";
  assert.match(rateKey(ip), /^[0-9a-f]{32}$/);
  assert.notEqual(rateKey(ip), ipHash(ip).slice(0, 32), "not the hash kept in a consent record");
  process.env.FFC_LEADS_DATABASE_URL = "postgres://fake"; // no key, no sample key
  t.after(() => { delete process.env.FFC_LEADS_DATABASE_URL; });
  assert.match(rateKey(ip), /^[0-9a-f]{32}$/);
  assert.equal(rateKey(ip), rateKey(ip));
  assert.notEqual(rateKey(ip), rateKey("203.0.113.78"));
  for (const f of readdirSync("src", { recursive: true }) as string[])
    if (/\.ts$/.test(f)) assert.doesNotMatch(readFileSync(`src/${f}`, "utf8"), /allow\(`[^`]*\$\{(clientMeta\(req\)\.)?ip[ |}]/, f);
});

test("the lead's Activity shows the hold, and the lift with how it was verified", async () => {
  await stop(await make("5550177090", { name: "FAKE Trail Person" }));
  await wait();
  const out = await intake({ name: "FAKE Trail Person", phone: "5550177090", consent: true, consentVersion: "2026-12-v1", lang: "en", source: { state: "SC", lang: "en" } }, "website", { ip: "", userAgent: "" });
  assert.ok(out.ok);
  assert.equal((await post(out.lead.id, GOOD)).status, 200);
  const shown = describe(await store.activity({ leadId: out.lead.id }, 100), (a) => a, () => "");
  assert.ok(shown.some((x) => x.title === "Held: this number asked to stop before" && /^Stopped on \d{4}-\d{2}-\d{2}$/.test(x.change)));
  assert.ok(shown.some((x) => x.title === "Do-not-contact lifted" && x.change === "Inbound call from that number"));
});
