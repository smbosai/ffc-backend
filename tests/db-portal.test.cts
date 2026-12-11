// The firm portal against Postgres, through its routes, with real sign-ins: terms, then a lead, then acknowledge or
// decline. Environment first: the store and auth are chosen when first imported.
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

test("owner reads and accepts the terms, a lead arrives, contact appears only after acknowledging", async () => {
  const firm = await newFirm("FAKE Portal Firm"), other = await newFirm("FAKE Other Firm");
  const owner = await person(firm, "owner@example.com", "owner"), intake = await person(firm, "intake@example.com", "staff");
  const stranger = await person(other, "stranger@example.com", "owner"), halfway = await person(firm, "halfway@example.com", "owner", false);
  assert.equal((await R.list.GET(as(halfway))).status, 401); // password alone opens nothing
  assert.equal((await R.billing.GET(as(halfway))).status, 401);
  assert.equal((await R.billing.GET(as(intake))).status, 403);

  let home = await (await R.list.GET(as(owner))).json();
  assert.deepEqual([home.firm, home.termsNeeded, home.referrals], ["FAKE Portal Firm", true, []]);
  assert.equal((await R.billing.POST(as(owner, { version: 1, hash: "not-what-they-saw" }))).status, 409);
  assert.equal((await acceptTerms(owner)).status, 200);
  assert.equal((await (await R.list.GET(as(owner))).json()).termsNeeded, false);
  assert.equal((await R.billing.POST(as(owner, { action: "dispute", chargeId: "x", note: "n" }))).status, 404);

  const lead = await qualified(), ref = await send(lead, firm);
  home = await (await R.list.GET(as(intake))).json();
  assert.equal(home.referrals.length, 1);
  assert.doesNotMatch(JSON.stringify(home), /FAKE Claimant|55501830/); // summaries only
  assert.equal((await (await R.one.GET(as(intake), ctx(ref))).json()).referral.contact, null);
  assert.equal((await R.one.GET(as(stranger), ctx(ref))).status, 404);
  assert.equal((await R.one.POST(as(stranger, { action: "acknowledge" }), ctx(ref))).status, 404);
  assert.equal((await R.one.POST(as(intake, { action: "note", note: "x" }), ctx(ref))).status, 409); // not before acknowledging

  assert.equal((await R.one.POST(as(intake, { action: "acknowledge" }), ctx(ref))).status, 200);
  assert.equal((await R.one.POST(as(intake, { action: "acknowledge" }), ctx(ref))).status, 200); // twice is harmless
  assert.match((await (await R.one.GET(as(intake), ctx(ref))).json()).referral.contact.name, /^FAKE Claimant/);
  assert.ok((await L.store.store.audit(lead)).some((e) => e.action === "practice.viewed"));
  assert.equal((await R.one.POST(as(owner, { action: "decline" }), ctx(ref))).status, 409);
});

test("declining is for owners, and puts the lead back in Qualified; the other firm routes stay closed", async () => {
  const firm = await newFirm("FAKE Declining Firm");
  const owner = await person(firm, "owner2@example.com", "owner"), intake = await person(firm, "intake2@example.com", "staff");
  await acceptTerms(owner);
  const lead = await qualified(), ref = await send(lead, firm);
  assert.equal(await status(lead), "sent_to_attorney");
  assert.equal((await R.one.POST(as(intake, { action: "decline" }), ctx(ref))).status, 403);
  assert.equal((await R.one.POST(as(owner, { action: "decline" }), ctx(ref))).status, 200);
  assert.equal(await status(lead), "qualified");
  assert.equal((await R.one.GET(as(owner), ctx(ref))).status, 404);
  assert.equal((await (await R.list.GET(as(owner))).json()).referrals.length, 0);
  for (const route of [R.alerts, R.members]) assert.ok([401, 404].includes((await route.GET(as(owner))).status));
});

test("a session cookie without the bearer token is not enough", async () => {
  const req = new Request("http://localhost:3000/x", { headers: { cookie: "better-auth.session_token=anything" } });
  assert.equal((await R.list.GET(req)).status, 401);
});

test("an emailed invite verifies the address; a hand-passed link does not; a changed address is unverified again", async () => {
  const { eq } = require("drizzle-orm") as typeof import("drizzle-orm");
  const { inviteFirmUser, acceptFirmInvite, firmPeople } = require("../src/lib/practice/db-invites") as typeof import("../src/lib/practice/db-invites");
  const firm = await newFirm("FAKE Invite Firm");
  const verified = async (email: string) => (await firmPeople(firm)).find((m) => m.email === email)?.emailVerified;

  const byHand = await inviteFirmUser(firm, { email: "hand@example.com", name: "FAKE Hand", role: "owner" }, "t");
  assert.ok(typeof byHand === "object" && !byHand.emailed);
  assert.equal(await acceptFirmInvite(byHand.token, PASSWORD), "ok");
  assert.equal(await acceptFirmInvite(byHand.token, PASSWORD), "gone"); // single use
  assert.equal(await verified("hand@example.com"), false);
  assert.equal(await inviteFirmUser(firm, { email: "hand@example.com", name: "x", role: "staff" }, "t"), "email_taken");

  // Email on: a stand-in for the mail service takes the message, and only it holds the link.
  const real = globalThis.fetch;
  let mailed = "";
  Object.assign(process.env, { RESEND_API_KEY: "test-not-a-key", FFC_ACCOUNT_EMAIL_FROM: "accounts@example.com" });
  globalThis.fetch = async (_url, init) => { mailed = JSON.parse(String(init!.body)).text; return new Response("{}"); };
  let out;
  try { out = await inviteFirmUser(firm, { email: "post@example.com", name: "FAKE Post", role: "staff" }, "t"); }
  finally { globalThis.fetch = real; delete process.env.RESEND_API_KEY; }
  assert.deepEqual(out, { emailed: true, mail: "sent" }); // the admin is not given the link
  const token = /\/practice\/invite#(\S+)/.exec(mailed)![1];
  assert.equal(await verified("post@example.com"), undefined); // nothing exists until they accept
  assert.equal(await acceptFirmInvite(token, PASSWORD), "ok");
  assert.equal(await verified("post@example.com"), true);

  await L.db.db().update(L.schema.user).set({ name: "FAKE Renamed" }).where(eq(L.schema.user.email, "post@example.com"));
  assert.equal(await verified("post@example.com"), true);
  await L.db.db().update(L.schema.user).set({ email: "moved@example.com" }).where(eq(L.schema.user.email, "post@example.com"));
  assert.equal(await verified("moved@example.com"), false);
  assert.equal(await acceptFirmInvite("made-up", PASSWORD), "gone");
});

test("a database two-step reset tells that person, or tells the admin that nobody was told", async () => {
  const { POST } = require("../src/app/api/v1/attorneys/[id]/members/[memberId]/reset-two-factor/route") as typeof import("../src/app/api/v1/attorneys/[id]/members/[memberId]/reset-two-factor/route");
  const { firmPeople } = require("../src/lib/practice/db-invites") as typeof import("../src/lib/practice/db-invites");
  const { eq } = require("drizzle-orm") as typeof import("drizzle-orm");
  const firm = await newFirm("FAKE Reset Firm");
  await person(firm, "reset.me@example.com", "owner");
  const [m] = await firmPeople(firm);
  const [admin] = await L.db.db().insert(L.schema.user).values({ id: "fake-admin-reset", name: "FAKE Admin", email: "admin.reset@example.com", role: "admin", twoFactorEnabled: true }).returning();
  const token = "fake-admin-session-token-0123456789";
  await L.db.db().insert(L.schema.session).values({ id: "fake-admin-session", userId: admin.id, token, expiresAt: new Date(Date.now() + 3600_000) });
  const call = async () => (await POST(as(token, {}), { params: Promise.resolve({ id: firm, memberId: m.id }) } as never)).json();

  const real = globalThis.fetch;
  const mails: { to: string; subject: string }[] = [];
  Object.assign(process.env, { RESEND_API_KEY: "test-not-a-key", FFC_ACCOUNT_EMAIL_FROM: "accounts@example.com" });
  globalThis.fetch = async (_url, init) => { mails.push(JSON.parse(String(init!.body))); return new Response("{}"); };
  try { assert.deepEqual(await call(), { ok: true, mail: "sent" }); }
  finally { globalThis.fetch = real; delete process.env.RESEND_API_KEY; }
  assert.deepEqual(mails.map((x) => [x.to, x.subject]), [["reset.me@example.com", "Your two-step sign-in was reset"]]);
  assert.deepEqual(await call(), { ok: true, mail: "off" });
  assert.ok((await L.db.db().select().from(L.schema.user).where(eq(L.schema.user.id, m.id)))[0].twoFactorEnabled === false);
});
