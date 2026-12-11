// The admin license and terms routes against Postgres, called as a really signed-in admin: what they write is what
// sending a lead checks. Environment first: the store and auth are chosen when first imported.
import assert from "node:assert/strict";
import { before, test } from "node:test";

Object.assign(process.env, { FFC_LEADS_DATABASE_URL: "postgres://test:test@localhost:1/test", FFC_LEADS_AUTH_SECRET: "test-only-secret-test-only-secret-1234", FFC_LEADS_AUTH_URL: "http://localhost:3000", FFC_IP_HASH_SALT: "test-salt-not-a-secret" });

/* eslint-disable @typescript-eslint/no-require-imports -- loaded after the environment is set */
const PASSWORD = "staff-password-123";
const day = (n = 0) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const as = (token: string, body?: unknown) => new Request("http://localhost:3000/x", { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const ctx = (id: string) => ({ params: Promise.resolve({ id, referralId: "" }) }) as never;
let admin = "", agent = "";
type Route = Record<"GET" | "POST", (r: Request, c?: never) => Promise<Response>>;
let R: { licences: Route; terms: Route; followups: Route };
let L: { db: typeof import("../src/db"); schema: typeof import("../src/db/schema"); store: typeof import("../src/lib/store") };

before(async () => {
  const { testDb } = require("./pg-helper") as typeof import("./pg-helper");
  const dbModule = require("../src/db") as typeof import("../src/db");
  dbModule.useTestDb((await testDb()).db);
  L = { db: dbModule, schema: require("../src/db/schema"), store: require("../src/lib/store") };
  R = { licences: require("../src/app/api/v1/attorneys/[id]/licences/route"), terms: require("../src/app/api/v1/attorneys/[id]/terms/route"), followups: require("../src/app/api/v1/followups/route") };
  const { makeAuth, getAuth } = require("../src/lib/auth") as typeof import("../src/lib/auth");
  const { makeStaff } = require("../src/lib/staff") as typeof import("../src/lib/staff");
  const { eq } = require("drizzle-orm") as typeof import("drizzle-orm");
  const signIn = async (role: "admin" | "agent") => {
    const email = `${role}@example.com`;
    const made = await makeAuth({ allowSignUp: true }).api.signUpEmail({ body: { email, name: `FAKE ${role}`, password: PASSWORD } });
    await makeStaff(made.user.id, role);
    const token = (await getAuth().api.signInEmail({ body: { email, password: PASSWORD }, returnHeaders: true })).headers.get("set-auth-token")!;
    await L.db.db().update(L.schema.user).set({ twoFactorEnabled: true }).where(eq(L.schema.user.email, email));
    return token;
  };
  admin = await signIn("admin");
  agent = await signIn("agent");
});

const newFirm = async (name: string) => (await L.db.db().insert(L.schema.attorneys).values({ firm: name, states: ["FL"], languages: ["en"] }).returning())[0].id;
const LICENCE = { state: "FL", holder: "FAKE Lawyer", number: "FAKE-1", verifiedOn: day(-1), via: "FAKE bar site" };
let phones = 5550182000;
async function qualified() {
  const { parseIntake } = require("../src/lib/validate") as typeof import("../src/lib/validate");
  const { eq } = require("drizzle-orm") as typeof import("drizzle-orm");
  const p = parseIntake({ name: `FAKE Person ${++phones}`, phone: String(phones), consent: true, consentVersion: "2026-12-v1", lang: "en", accidentType: "Car Accidents", source: { state: "FL", lang: "en" } });
  assert.ok(p.ok);
  const l = await L.store.store.create(p.value, "website", { ip: "", userAgent: "" });
  await L.db.db().update(L.schema.leads).set({ status: "qualified" }).where(eq(L.schema.leads.id, l.id));
  return l.id;
}
const refer = (lead: string, firm: string) => L.store.store.refer(lead, firm, "t", { fields: null, method: "portal", note: "" });
const accept = async (firm: string) => {
  const { termsRepo } = require("../src/lib/repo/terms") as typeof import("../src/lib/repo/terms");
  const repo = termsRepo(L.db.db() as never, firm);
  await repo.accept(1, (await repo.history())[0].textHash, { memberId: "owner", ip: "", userAgent: "t" });
};

test("an admin records a license and publishes terms; only then can a lead be sent", async () => {
  const firm = await newFirm("FAKE Admin Routes"), lead = await qualified();
  assert.equal((await R.licences.POST(as(agent, LICENCE), ctx(firm))).status, 403);
  assert.equal((await R.licences.POST(as(admin, { ...LICENCE, verifiedOn: day(3) }), ctx(firm))).status, 422);
  assert.equal((await R.licences.POST(as(admin, LICENCE), ctx(firm))).status, 201);
  assert.deepEqual((await (await R.licences.GET(as(agent), ctx(firm))).json()).licences.map((l: { state: string; status: string }) => [l.state, l.status]), [["FL", "ok"]]);
  assert.equal(await refer(lead, firm), "no_terms");

  assert.equal((await R.terms.GET(as(agent), ctx(firm))).status, 403);
  assert.equal((await R.terms.POST(as(admin, { effectiveOn: day(), leadFeeCents: 10000, signedFeeCents: 100 }), ctx(firm))).status, 422);
  assert.equal((await R.terms.POST(as(admin, { effectiveOn: day(), leadFeeCents: 10000 }), ctx(firm))).status, 201);
  let view = await (await R.terms.GET(as(admin), ctx(firm))).json();
  assert.deepEqual([view.versions.length, view.receivingAllowed, view.signedFee, view.versions[0].acceptedAt], [1, false, false, null]);
  await accept(firm);
  view = await (await R.terms.GET(as(admin), ctx(firm))).json();
  assert.deepEqual([view.receivingAllowed, view.versions[0].current, Boolean(view.versions[0].acceptedAt)], [true, true, true]);
  assert.equal(typeof (await refer(lead, firm)), "object");
  assert.equal((await R.licences.GET(as(admin), ctx("00000000-0000-4000-8000-000000000009"))).status, 404);
});

test("suspending takes the database referral back; a lapse raises a task that stays handled", async () => {
  const make = async (name: string) => {
    const firm = await newFirm(name);
    await R.licences.POST(as(admin, LICENCE), ctx(firm));
    await R.terms.POST(as(admin, { effectiveOn: day(), leadFeeCents: 10000 }), ctx(firm));
    await accept(firm);
    const lead = await qualified();
    const r = await refer(lead, firm);
    assert.ok(typeof r === "object", String(r));
    return { firm, lead, ref: r.id };
  };
  const revoke = (firm: string, reason: string) => R.licences.POST(as(admin, { revoke: { state: "FL", reason } }), ctx(firm));
  const tasks = async () => (await (await R.followups.GET(as(admin))).json()).licenseTasks as { referralId: string }[];

  const s = await make("FAKE Suspended");
  assert.deepEqual(await (await revoke(s.firm, "suspended")).json(), { ok: true, withdrawn: 1, rerouted: 0 });
  assert.equal((await L.store.store.referral(s.ref))!.outcome, "withdrawn");
  assert.equal(await refer(await qualified(), s.firm), "no_license");
  assert.deepEqual(await tasks(), []);

  const l = await make("FAKE Lapsed");
  assert.equal((await revoke(l.firm, "lapsed")).status, 200);
  assert.deepEqual((await tasks()).map((t) => t.referralId), [l.ref]);
  assert.equal((await R.followups.POST(as(agent, { referralId: l.ref, licenseHandled: true }))).status, 403);
  assert.equal((await R.followups.POST(as(admin, { referralId: l.ref, licenseHandled: true }))).status, 200);
  assert.deepEqual(await tasks(), []);
  assert.equal((await R.followups.POST(as(admin, { referralId: l.ref }))).status, 404); // chasing a firm is not built for a database yet
});

test("a go-live test lead is never sent to a firm and never linked to a real person", async () => {
  const { eq } = require("drizzle-orm") as typeof import("drizzle-orm");
  const { linkNewLead } = require("../src/lib/repo/duplicates") as typeof import("../src/lib/repo/duplicates");
  const firm = await newFirm("FAKE Test Lead Firm");
  await R.licences.POST(as(admin, LICENCE), ctx(firm));
  await R.terms.POST(as(admin, { effectiveOn: day(), leadFeeCents: 10000 }), ctx(firm));
  await accept(firm);
  const row = async (id: string) => (await L.db.db().select().from(L.schema.leads).where(eq(L.schema.leads.id, id)))[0];
  const real = await row(await qualified());
  // The same person's name, number and email, marked as intake marks a smoke test.
  const testRow = async (extra: object) => {
    const [made] = await L.db.db().insert(L.schema.leads).values({ ...real, id: undefined, intakeKey: null, createdAt: undefined, duplicateOf: null, relatedTo: null, caseCheckedAt: null, utm: { ffc_test: "yes" }, ...extra }).returning();
    await linkNewLead(L.db.db() as never, made.id);
    return row(made.id);
  };
  const t = await testRow({});
  assert.deepEqual([t.duplicateOf, t.relatedTo], [null, null]);
  assert.equal(await refer(t.id, firm), "test_lead");
  // A real request arriving after a test one with the same number does not join it either.
  const t2 = await testRow({ phone: "5550189999", email: "" });
  const [later] = await L.db.db().insert(L.schema.leads).values({ ...real, id: undefined, intakeKey: null, createdAt: undefined, phone: "5550189999", email: "", duplicateOf: null, relatedTo: null, caseCheckedAt: null, utm: {} }).returning();
  await linkNewLead(L.db.db() as never, later.id);
  assert.deepEqual([(await row(later.id)).duplicateOf, (await row(t2.id)).duplicateOf], [null, null]);
  assert.deepEqual(await L.store.store.duplicateCandidates(t.id), []);
  assert.ok(!(await L.store.store.duplicateCandidates(real.id)).some((x) => x.id === t.id));
  assert.equal(await L.store.store.mergeLeads(real.id, t.id, "t", "same person", false), "not_same_person");
});
