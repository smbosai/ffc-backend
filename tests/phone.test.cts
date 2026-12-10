// Phone screen: staff only, the lead goes through the shared intake, and no lead without spoken consent.
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
delete process.env.FFC_LEADS_DATABASE_URL;
import { store } from "../src/lib/store";
import { QUESTIONS, closingLine } from "../src/lib/phone/script";
import { processLead } from "../src/lib/routing/router";
import { FAULTS } from "../src/lib/types";
import { intake } from "../src/lib/intake";
import { PHONE_CONSENT_VERSION } from "../src/lib/consent";
import { resetPhone, getCall } from "../src/lib/phone/store";
import { GET as getPresence, PUT as putPresence } from "../src/app/api/v1/phone/presence/route";
import { GET as calls, POST as simulate } from "../src/app/api/v1/phone/calls/route";
import { POST as act } from "../src/app/api/v1/phone/calls/[id]/route";
import { POST as createLead } from "../src/app/api/v1/phone/calls/[id]/lead/route";
import { POST as webIntake } from "../src/app/api/v1/leads/route";

const ADMIN = "dev-token", AGENT = "dev-agent-token";
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const req = (token: string, method = "GET", body?: unknown) =>
  new Request("http://x/api/v1/phone", { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const available = (token = AGENT) => putPresence(req(token, "PUT", { presence: "available" }));
const ringIn = async (lang = "en") => (await (await simulate(req(AGENT, "POST", { lang }))).json()) as { id: string; routedTo: string };
const answered = async () => { await available(); const { id } = await ringIn(); assert.equal((await act(req(AGENT, "POST", { action: "answer" }), ctx(id))).status, 200); return id; };
const answers = { name: "FAKE Caller", phone: "(555) 010-0150", state: "FL", accidentType: "car-accidents", injured: "yes", represented: "no", accidentWhen: "week", fault: "other_side_mostly", otherPartyType: "company", otherPartyCompany: "FAKE Freight", consent: true, lang: "es" };
const count = async () => (await store.list({})).length;
beforeEach(() => resetPhone());

test("staff only: no token, a firm session and a junk token are refused on every phone route", async () => {
  for (const token of ["", "prc_firm-session", "nope"]) {
    for (const r of [await getPresence(req(token)), await putPresence(req(token, "PUT", { presence: "available" })), await calls(req(token)), await simulate(req(token, "POST", {})), await act(req(token, "POST", { action: "answer" }), ctx("x")), await createLead(req(token, "POST", answers), ctx("x"))])
      assert.equal(r.status, 401, token);
  }
  for (const token of [ADMIN, AGENT]) assert.equal((await calls(req(token))).status, 200);
});

test("with a database there is no phone system at all", async () => {
  process.env.FFC_LEADS_DATABASE_URL = "postgres://x:y@127.0.0.1:1/z";
  try { assert.notEqual((await calls(req(AGENT))).status, 200); } finally { delete process.env.FFC_LEADS_DATABASE_URL; }
});

test("nobody Available: the call goes to the AI seam; number stays masked until answered", async () => {
  assert.equal((await ringIn()).routedTo, "ai");
  await available();
  const { id, routedTo } = await ringIn("es");
  assert.equal(routedTo, "agents");
  const b = await (await calls(req(AGENT))).json();
  assert.equal(b.ringing.id, id);
  assert.doesNotMatch(JSON.stringify(b), /010-0\d{3}/);
  const a = await (await act(req(AGENT, "POST", { action: "answer" }), ctx(id))).json();
  assert.match(a.call.from, /^\(555\) 010-0/);
  // someone else sees it masked and cannot control it
  const other = await (await calls(req(ADMIN))).json();
  assert.doesNotMatch(JSON.stringify(other), /010-0\d{3}/);
  assert.equal((await act(req(ADMIN, "POST", { action: "hangup" }), ctx(id))).status, 403);
  assert.equal((await createLead(req(ADMIN, "POST", answers), ctx(id))).status, 403);
});

test("no lead without consent", async () => {
  const id = await answered(), before = await count();
  for (const consent of [false, undefined, "true"]) {
    const r = await createLead(req(AGENT, "POST", { ...answers, consent }), ctx(id));
    assert.equal(r.status, 422);
    assert.equal((await r.json()).error, "consent_required");
  }
  assert.equal(await count(), before);
});

test("the lead is created through intake: channel phone_agent, agent id, answers saved, once", async () => {
  const id = await answered(), before = await count();
  const r = await createLead(req(AGENT, "POST", answers), ctx(id));
  assert.equal(r.status, 201);
  const leadId = (await r.json()).id as string;
  const l = (await store.get(leadId))!;
  assert.equal(l.source.channel, "phone_agent");
  assert.equal(l.language, "es");
  assert.equal(l.state, "FL");
  assert.equal(l.source.practice, "car-accidents");
  assert.equal(l.otherPartyCompany, "FAKE Freight");
  assert.equal(l.fault, "other_side_mostly");
  assert.equal(l.consent.version, PHONE_CONSENT_VERSION);
  assert.equal(l.consent.ip, "");
  assert.ok((await store.audit(leadId)).some((e) => e.action === "lead.created" && e.actor === "dev-agent"));
  assert.equal((await createLead(req(AGENT, "POST", answers), ctx(id))).status, 200);
  assert.equal(await count(), before + 1);

  await act(req(AGENT, "POST", { action: "hangup" }), ctx(id));
  assert.equal((await act(req(AGENT, "POST", { action: "wrapup", notes: "FAKE note" }), ctx(id))).status, 200);
  assert.equal(getCall(id)!.disposition, "lead_created");
  assert.equal((await store.notes(leadId)).length, 1);
});

test("a call cannot be finished without an outcome, and 'lead created' cannot be claimed by hand", async () => {
  const id = await answered();
  await act(req(AGENT, "POST", { action: "hangup" }), ctx(id));
  for (const disposition of [undefined, "lead_created", "nonsense"]) assert.equal((await act(req(AGENT, "POST", { action: "wrapup", disposition }), ctx(id))).status, 422);
  assert.equal((await act(req(AGENT, "POST", { action: "wrapup", disposition: "wrong_number" }), ctx(id))).status, 200);
});

test("spoken consent wording is for calls only, written wording never for a call", async () => {
  const body = { name: "FAKE", phone: "5550100000", consent: true, consentVersion: PHONE_CONSENT_VERSION, lang: "en", source: { url: "https://x.test/" } };
  const r = await webIntake(req(ADMIN, "POST", body));
  assert.equal(r.status, 422);
  assert.equal((await r.json()).error, "wrong_consent_version");
});

test("never in production: no phone routes, and draft consent wording is refused", async () => {
  const env = process.env as Record<string, string | undefined>, was = env.NODE_ENV;
  const id = await answered(), before = await count();
  env.NODE_ENV = "production";
  try {
    assert.notEqual((await calls(req(AGENT))).status, 200);
    assert.notEqual((await createLead(req(AGENT, "POST", answers), ctx(id))).status, 201);
    const r = await intake({ name: "FAKE", phone: "5550100000", consent: true, consentVersion: PHONE_CONSENT_VERSION, lang: "en", source: { url: "" } }, "phone_agent", { ip: "", userAgent: "" });
    assert.deepEqual(r, { ok: false, error: "consent_not_approved" });
  } finally { env.NODE_ENV = was; }
  assert.equal(await count(), before);
});

test("transfer only to a listed target", async () => {
  const id = await answered();
  for (const to of [undefined, "+15550100999", "__proto__"]) assert.equal((await act(req(AGENT, "POST", { action: "transfer", to }), ctx(id))).status, 422);
  assert.equal((await act(req(AGENT, "POST", { action: "transfer", to: "supervisor" }), ctx(id))).status, 200);
});

test("every script answer is a value intake keeps", () => {
  for (const o of QUESTIONS.find((q) => q.id === "fault")!.options) assert.ok((FAULTS as readonly string[]).includes(o.v), o.v);
});

test("a declined call is logged as declined, not as nobody available", async () => {
  await available();
  const { id } = await ringIn();
  await act(req(AGENT, "POST", { action: "decline" }), ctx(id));
  assert.equal(getCall(id)!.state, "declined");
});

test("the agent sees the routing result, and the closing line promises nothing it cannot keep", async () => {
  const id = await answered();
  const leadId = (await (await createLead(req(AGENT, "POST", { ...answers, represented: "yes" }), ctx(id))).json()).id as string;
  const board = async () => (await (await calls(req(AGENT))).json()).routing;
  assert.deepEqual((await board()).reasons, ["auto_assign_off"]); // tests run with automatic assignment off
  await processLead(leadId);
  const r = await board();
  assert.equal(r.status, "not_qualified");
  assert.deepEqual(r.reasons, ["has_lawyer"]);
  assert.equal(closingLine("car-accidents", "FL", "en"), "We've passed your request to an independent attorney's office that handles car accident cases in Florida. They should contact you soon. If you don't hear from them, call us back.");
  assert.equal(closingLine("", "", "es"), "Hemos enviado su solicitud a una oficina de abogados independiente que atiende casos. Deberían comunicarse con usted pronto. Si no tiene noticias, vuelva a llamarnos.");
});
