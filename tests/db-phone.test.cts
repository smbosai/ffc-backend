// The phone console against Postgres, through its routes, with two signed-in agents. Fake 555 numbers only.
import assert from "node:assert/strict";
import { before, test } from "node:test";

Object.assign(process.env, { FFC_LEADS_DATABASE_URL: "postgres://test:test@localhost:1/test", FFC_LEADS_AUTH_SECRET: "test-only-secret-test-only-secret-1234", FFC_LEADS_AUTH_URL: "http://localhost:3000", FFC_IP_HASH_SALT: "test-salt-not-a-secret" });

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
