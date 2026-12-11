// The web chat against Postgres: what it may change once a firm is involved. Environment first: the store and auth are chosen when first imported.
import assert from "node:assert/strict";
import { before, test } from "node:test";

Object.assign(process.env, { FFC_LEADS_DATABASE_URL: "postgres://test:test@localhost:1/test", FFC_LEADS_AUTH_SECRET: "test-only-secret-test-only-secret-1234", FFC_LEADS_AUTH_URL: "http://localhost:3000", FFC_IP_HASH_SALT: "test-salt-not-a-secret" });

/* eslint-disable @typescript-eslint/no-require-imports -- loaded after the environment is set */
const PASSWORD = "firm-password-123";
const day = () => new Date().toISOString().slice(0, 10);
const as = (token: string, body?: unknown) => new Request("http://localhost:3000/x", { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) }) as never;
type Route = Record<"GET" | "POST", (r: Request, c?: never) => Promise<Response>>;
let R: { list: Route; one: Route; billing: Route; alerts: { GET: Route["GET"] }; members: { GET: Route["GET"] } };
let L: { db: typeof import("../src/db"); schema: typeof import("../src/db/schema"); store: typeof import("../src/lib/store") };

before(async () => {
  const { testDb } = require("./pg-helper") as typeof import("./pg-helper");
  const dbModule = require("../src/db") as typeof import("../src/db");
  dbModule.useTestDb((await testDb()).db);
  L = { db: dbModule, schema: require("../src/db/schema"), store: require("../src/lib/store") };
  R = {
    list: require("../src/app/api/v1/practice/referrals/route"), one: require("../src/app/api/v1/practice/referrals/[id]/route"),
    billing: require("../src/app/api/v1/practice/billing/route"), alerts: require("../src/app/api/v1/practice/alerts/route"), members: require("../src/app/api/v1/practice/members/route"),
  };
});

async function person(firmId: string, email: string, role: "owner" | "staff", twoStep = true) {
  const { createFirmUser } = require("../src/lib/firm-users") as typeof import("../src/lib/firm-users");
  const { getAuth } = require("../src/lib/auth") as typeof import("../src/lib/auth");
  const { eq } = require("drizzle-orm") as typeof import("drizzle-orm");
  await createFirmUser({ firmId, email, name: `FAKE ${role}`, role, password: PASSWORD });
  const token = (await getAuth().api.signInEmail({ body: { email, password: PASSWORD }, returnHeaders: true })).headers.get("set-auth-token")!;
  if (twoStep) await L.db.db().update(L.schema.user).set({ twoFactorEnabled: true }).where(eq(L.schema.user.email, email));
  return token;
}
async function newFirm(name: string) {
  const [a] = await L.db.db().insert(L.schema.attorneys).values({ firm: name, states: ["FL"], languages: ["en"] }).returning();
  await L.db.db().insert(L.schema.firmLicenses).values({ attorneyId: a.id, state: "FL", holder: "FAKE", number: "1", verifiedOn: day(), via: "test", verifiedBy: "t", reverifyBy: "2099-01-01" });
  const { termsRepo } = require("../src/lib/repo/terms") as typeof import("../src/lib/repo/terms");
  assert.equal(await termsRepo(L.db.db() as never, a.id).publish({ effectiveOn: day(), leadFeeCents: 10000 }, "t"), 1);
  return a.id;
}
let phones = 5550183000;
async function qualified() {
  const { parseIntake } = require("../src/lib/validate") as typeof import("../src/lib/validate");
  const { eq } = require("drizzle-orm") as typeof import("drizzle-orm");
  const p = parseIntake({ name: `FAKE Claimant ${++phones}`, phone: String(phones), consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", source: { state: "FL", lang: "en" } });
  assert.ok(p.ok);
  const l = await L.store.store.create(p.value, "website", { ip: "", userAgent: "" });
  await L.db.db().update(L.schema.leads).set({ status: "qualified" }).where(eq(L.schema.leads.id, l.id));
  return l.id;
}
const send = async (lead: string, firm: string) => {
  const r = await L.store.store.refer(lead, firm, "t", { fields: null, method: "portal", note: "" });
  assert.ok(typeof r === "object", String(r));
  return r.id;
};
const acceptTerms = async (token: string) => {
  const v = (await (await R.billing.GET(as(token))).json()).versions[0];
  return R.billing.POST(as(token, { version: v.version, hash: v.hash }));
};
const status = async (lead: string) => (await L.store.store.get(lead))!.status;

const say = (token: string, ref: string, body: object) => R.one.POST(as(token, body), ctx(ref));
const session = () => require("../src/lib/qualifier/chat-session") as typeof import("../src/lib/qualifier/chat-session");
async function chatLead() {
  const { randomUUID } = require("node:crypto") as typeof import("node:crypto");
  const { parseIntake } = require("../src/lib/validate") as typeof import("../src/lib/validate");
  const { eq } = require("drizzle-orm") as typeof import("drizzle-orm");
  const key = randomUUID();
  const p = parseIntake({ name: `FAKE Chatter ${++phones}`, phone: String(phones), consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", source: { state: "FL", lang: "en" } });
  assert.ok(p.ok);
  const l = await L.store.store.create(p.value, "website", { ip: "", userAgent: "", key });
  await L.db.db().update(L.schema.leads).set({ status: "qualified" }).where(eq(L.schema.leads.id, l.id));
  return { key, id: l.id };
}
const turn = async (key: string, text?: string) => {
  const r = await session().chatTurn(key, "en", text ? { text } : {});
  assert.ok(typeof r !== "string", String(r));
  return r;
};

test("a chat is on outside production, and a request for a person holds the lead from firms", async () => {
  assert.equal(session().chatOn(), true);
  const firm = await newFirm("FAKE Chat Firm");
  await acceptTerms(await person(firm, "c-owner@example.com", "owner"));
  const l = await chatLead();
  await turn(l.key);
  assert.equal((await turn(l.key, "I want a person")).done, true);
  assert.equal(await L.store.store.refer(l.id, firm, "t", { fields: null, method: "portal", note: "" }), "needs_review");
  assert.equal((await session().transcriptFor(l.id)).length, 1);
});

test("'stop' before the firm opens takes the lead back; after, nothing is withdrawn and the firm is told", async () => {
  const firm = await newFirm("FAKE Chat Holder");
  const owner = await person(firm, "c2-owner@example.com", "owner");
  await acceptTerms(owner);

  // Not opened yet. The chat starts first: a referred lead takes no new chat.
  const unopened = await chatLead();
  await turn(unopened.key);
  const ref1 = await send(unopened.id, firm);
  await turn(unopened.key, "stop contacting me");
  assert.equal(await status(unopened.id), "closed_lost");
  assert.equal((await R.one.GET(as(owner), ctx(ref1))).status, 404);

  const opened = await chatLead();
  await turn(opened.key);
  const ref2 = await send(opened.id, firm);
  assert.equal((await say(owner, ref2, { action: "acknowledge" })).status, 200);
  await turn(opened.key, "stop contacting me");
  assert.equal(await status(opened.id), "sent_to_attorney", "the firm keeps it; staff decide");
  const seen = (await (await R.one.GET(as(owner), ctx(ref2))).json()).referral;
  const { STOP_NOTICE } = require("../src/lib/messaging/stop-notice") as typeof import("../src/lib/messaging/stop-notice");
  assert.deepEqual(seen.messages.map((m: { body: string }) => m.body), [STOP_NOTICE]);
  assert.ok((await L.store.store.notes(opened.id)).some((n) => n.body.startsWith("URGENT: Client asked not to be contacted")));
});
