// The phone console against Postgres, through its routes, with two signed-in agents. Fake 555 numbers only.
import assert from "node:assert/strict";
import { before, test } from "node:test";

Object.assign(process.env, { FFC_LEADS_DATABASE_URL: "postgres://test:test@localhost:1/test", FFC_LEADS_AUTH_SECRET: "test-only-secret-test-only-secret-1234", FFC_LEADS_AUTH_URL: "http://localhost:3000", FFC_IP_HASH_SALT: "test-salt-not-a-secret", FFC_LEADS_INTAKE_SECRET: "test-intake-secret" });

/* eslint-disable @typescript-eslint/no-require-imports -- loaded after the environment is set */
const PASSWORD = "agent-password-123";
const as = (token: string, body?: unknown, method = body ? "POST" : "GET") => new Request("http://localhost:3000/x", { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) }) as never;
type Route = Record<"GET" | "POST" | "PUT", (r: Request, c?: never) => Promise<Response>>;
let R: { presence: Route; calls: Route; call: Route; lead: Route };
let L: { db: typeof import("../src/db"); schema: typeof import("../src/db/schema"); store: typeof import("../src/lib/store") };

before(async () => {
  const { testDb } = require("./pg-helper") as typeof import("./pg-helper");
  const dbModule = require("../src/db") as typeof import("../src/db");
  dbModule.useTestDb((await testDb()).db);
  L = { db: dbModule, schema: require("../src/db/schema"), store: require("../src/lib/store") };
  R = { presence: require("../src/app/api/v1/phone/presence/route"), calls: require("../src/app/api/v1/phone/calls/route"), call: require("../src/app/api/v1/phone/calls/[id]/route"), lead: require("../src/app/api/v1/phone/calls/[id]/lead/route") };
});

async function agent(email: string, name: string) {
  const { makeAuth, getAuth } = require("../src/lib/auth") as typeof import("../src/lib/auth");
  const { makeStaff } = require("../src/lib/staff") as typeof import("../src/lib/staff");
  const { eq } = require("drizzle-orm") as typeof import("drizzle-orm");
  const made = await makeAuth({ allowSignUp: true }).api.signUpEmail({ body: { email, name, password: PASSWORD } });
  await makeStaff(made.user.id, "agent");
  const token = (await getAuth().api.signInEmail({ body: { email, password: PASSWORD }, returnHeaders: true })).headers.get("set-auth-token")!;
  await L.db.db().update(L.schema.user).set({ twoFactorEnabled: true }).where(eq(L.schema.user.id, made.user.id));
  return token;
}
const board = async (t: string) => (await R.calls.GET(as(t))).json();
const presence = (t: string, p: string) => R.presence.PUT(as(t, { presence: p }, "PUT"));
const ring = async (t: string) => (await R.calls.POST(as(t, { lang: "en" }))).json();
const act = (t: string, id: string, body: object) => R.call.POST(as(t, body), ctx(id));

test("one agent takes a call, the number is hidden from the other, a lead is made once, deletion blanks the call", async () => {
  const ana = await agent("ana@example.com", "FAKE Ana"), ben = await agent("ben@example.com", "FAKE Ben");
  assert.equal((await ring(ana)).routedTo, "ai", "nobody is available yet");
  await presence(ana, "available");
  await presence(ben, "available");
  const { id } = await ring(ana);
  assert.match((await board(ben)).ringing.from, /•/);
  assert.equal((await act(ana, id, { action: "answer" })).status, 200);
  assert.equal((await act(ben, id, { action: "answer" })).status, 409, "already taken");
  assert.equal((await act(ben, id, { action: "hangup" })).status, 403);
  const mine = (await board(ana)).current;
  assert.deepEqual([mine.agentName, mine.mine, /•/.test(mine.from)], ["FAKE Ana", true, false]);
  assert.match((await board(ben)).log.find((c: { id: string }) => c.id === id).from, /•/);
  const second = (await ring(ben)).id;
  assert.equal((await act(ana, second, { action: "answer" })).status, 409, "one call at a time");

  const answers = { name: "FAKE Caller", phone: "(555) 018-7777", consent: true, lang: "en", state: "FL", accidentType: "car-accidents" };
  assert.equal((await R.lead.POST(as(ben, answers), ctx(id))).status, 403);
  const made = await (await R.lead.POST(as(ana, answers), ctx(id))).json();
  assert.equal(made.ok, true, JSON.stringify(made));
  assert.equal((await (await R.lead.POST(as(ana, answers), ctx(id))).json()).id, made.id);
  await act(ana, id, { action: "hangup" });
  assert.equal((await act(ana, id, { action: "wrapup", notes: "FAKE wants a callback" })).status, 200);
  assert.equal((await board(ana)).presence, "available");
  assert.ok((await L.store.store.notes(made.id)).some((n) => n.body === "FAKE wants a callback"));

  const P = require("../src/lib/repo/phone") as typeof import("../src/lib/repo/phone");
  const number = (await P.callDb(L.db.db() as never, id))!.from;
  await P.eraseCallRows(L.db.db() as never, [number]);
  const gone = (await P.callDb(L.db.db() as never, id))!;
  assert.deepEqual([gone.from, gone.notes, gone.disposition], ["", "", "lead_created"]);

  // The second call: both pass on it.
  await act(ana, second, { action: "decline" });
  assert.equal((await (await act(ben, second, { action: "decline" })).json()).call.state, "declined");
});

test("the daily clean-up blanks an old caller and removes a very old record, by the settings", async () => {
  const { purgeExpired } = require("../src/lib/retention") as typeof import("../src/lib/retention");
  const { phoneCalls } = require("../src/db/phone-schema") as typeof import("../src/db/phone-schema");
  const d = L.db.db(), now = Date.now(), ago = (days: number) => new Date(now - days * 86_400_000);
  await d.delete(phoneCalls);
  for (const [days, lang] of [[10, "en"], [91, "en"], [800, "es"]] as const)
    await d.insert(phoneCalls).values({ fromNumber: "(555) 010-0142", notes: "FAKE note", lang, state: "ended", disposition: "no_answer" as never, agentId: `a${days}`, startedAt: ago(days) });
  const left = async () => (await d.select().from(phoneCalls)).map((c) => [Math.round((now - c.startedAt.getTime()) / 86_400_000), c.fromNumber !== "", c.notes !== ""]).sort((a, b) => Number(a[0]) - Number(b[0]));
  const first = await purgeExpired(d as never, now);
  assert.deepEqual([first.phoneCalls, first.phoneNumbers], [1, 1]);
  assert.deepEqual(await left(), [[10, true, true], [91, false, false]]);
  assert.deepEqual(await purgeExpired(d as never, now).then((r) => [r.phoneCalls, r.phoneNumbers]), [0, 0], "safe to run twice");
  process.env.FFC_CALL_NUMBER_DAYS = "5";
  process.env.FFC_CALL_RECORD_MONTHS = "2";
  await purgeExpired(d as never, now);
  delete process.env.FFC_CALL_NUMBER_DAYS;
  delete process.env.FFC_CALL_RECORD_MONTHS;
  assert.deepEqual(await left(), [[10, false, false]]);
});

test("one person cannot hold two open calls, even when both answers pass the first check", async () => {
  const { phoneCalls } = require("../src/db/phone-schema") as typeof import("../src/db/phone-schema");
  const P = require("../src/lib/repo/phone") as typeof import("../src/lib/repo/phone");
  const d = L.db.db() as never;
  await L.db.db().delete(phoneCalls);
  const [a, b] = await L.db.db().insert(phoneCalls).values([1, 2].map(() => ({ fromNumber: "(555) 010-0143", lang: "en" as const, state: "ringing" as const }))).returning();
  const both = await Promise.all([a, b].map((c) => P.actDb(d, c.id, "answer", { id: "same-person", name: "FAKE" })));
  assert.deepEqual(both.map((r) => (typeof r === "string" ? r : r.state)).sort(), ["active", "busy"]);
});

test("a production build has no phone console and no chat", async () => {
  const carol = await agent("carol@example.com", "FAKE Carol");
  const chat = require("../src/app/api/v1/leads/chat/route") as Route;
  const env = process.env as Record<string, string>, was = env.NODE_ENV;
  env.NODE_ENV = "production";
  try {
    const id = "00000000-0000-0000-0000-000000000000";
    for (const res of [R.calls.GET(as(carol)), ring(carol), presence(carol, "available"), R.presence.GET(as(carol)), act(carol, id, { action: "answer" }), R.lead.POST(as(carol, {}), ctx(id))]) {
      const r = await res;
      assert.deepEqual(r instanceof Response ? [r.status, (await r.json()).error] : [404, r.error], [404, "not_available"]);
    }
    const said = await chat.POST(new Request("http://localhost:3000/x", { method: "POST", headers: { "x-ffc-intake-secret": "test-intake-secret", "idempotency-key": "chat-guard-0001", "content-type": "application/json" }, body: "{}" }));
    assert.deepEqual([said.status, (await said.json()).error], [404, "chat_off"]);
  } finally {
    if (was === undefined) delete env.NODE_ENV; else env.NODE_ENV = was;
  }
});

test("a retention setting out of range falls back to 90 days and 25 months: 0 must not delete everything", () => {
  const { callCutoffs } = require("../src/lib/calls") as typeof import("../src/lib/calls");
  const now = Date.UTC(2027, 0, 15), usual = callCutoffs(now);
  assert.deepEqual([(now - usual.unnamed.getTime()) / 86_400_000, usual.gone.toISOString().slice(0, 10)], [90, "2024-12-15"]);
  for (const bad of ["0", "-1", "999", "1.5", "soon", ""]) {
    Object.assign(process.env, { FFC_CALL_NUMBER_DAYS: bad, FFC_CALL_RECORD_MONTHS: bad });
    assert.deepEqual(callCutoffs(now), usual, `"${bad}"`);
  }
  delete process.env.FFC_CALL_NUMBER_DAYS;
  delete process.env.FFC_CALL_RECORD_MONTHS;
});
