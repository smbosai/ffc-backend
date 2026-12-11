// The rest of the firm portal against Postgres: messages, notes, outcomes, notices, erasure and the pause switch. Environment first: the store and auth are chosen when first imported.
import assert from "node:assert/strict";
import { before, test } from "node:test";

Object.assign(process.env, { FFC_LEADS_DATABASE_URL: "postgres://test:test@localhost:1/test", FFC_LEADS_AUTH_SECRET: "test-only-secret-test-only-secret-1234", FFC_LEADS_AUTH_URL: "http://localhost:3000", FFC_IP_HASH_SALT: "test-salt-not-a-secret" });

/* eslint-disable @typescript-eslint/no-require-imports -- loaded after the environment is set */
const PASSWORD = "firm-password-123";
const day = () => new Date().toISOString().slice(0, 10);
const as = (token: string, body?: unknown) => new Request("http://localhost:3000/x", { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) }) as never;
type Route = Record<"GET" | "POST", (r: Request, c?: never) => Promise<Response>>;
let X: { receiving: Route };
let R: { list: Route; one: Route; billing: Route; alerts: { GET: Route["GET"] }; members: { GET: Route["GET"] } };
let L: { db: typeof import("../src/db"); schema: typeof import("../src/db/schema"); store: typeof import("../src/lib/store") };

before(async () => {
  const { testDb } = require("./pg-helper") as typeof import("./pg-helper");
  const dbModule = require("../src/db") as typeof import("../src/db");
  dbModule.useTestDb((await testDb()).db);
  L = { db: dbModule, schema: require("../src/db/schema"), store: require("../src/lib/store") };
  X = { receiving: require("../src/app/api/v1/practice/receiving/route") };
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
const open = async (token: string, ref: string) => (await (await R.one.GET(as(token), ctx(ref))).json()).referral;
const repo = () => require("../src/lib/repo/threads") as typeof import("../src/lib/repo/threads");
const rows = async (table: "firmMessages" | "firmNotes") => (await L.db.db().select().from(L.schema[table])) as { referralId: string; body: string }[];

test("messages, notes and outcomes belong to one firm, and the person's contact cannot be pasted back", async () => {
  const firm = await newFirm("FAKE Thread Firm"), other = await newFirm("FAKE Nosy Firm");
  const owner = await person(firm, "t-owner@example.com", "owner"), intake = await person(firm, "t-intake@example.com", "staff");
  const nosy = await person(other, "nosy@example.com", "owner");
  await acceptTerms(owner);
  const lead = await qualified(), ref = await send(lead, firm);
  for (const body of [{ action: "message", body: "hi" }, { action: "note", note: "n" }, { action: "outcome", outcome: "unreachable" }])
    assert.equal((await say(intake, ref, body)).status, 409, "nothing before acknowledging");
  assert.equal((await say(intake, ref, { action: "acknowledge" })).status, 200);

  for (const body of [{ action: "message", body: "x" }, { action: "note", note: "x" }, { action: "outcome", outcome: "signed", date: day() }])
    assert.equal((await say(nosy, ref, body)).status, 404);
  assert.equal((await R.one.GET(as(nosy), ctx(ref))).status, 404);
  const { firmThreads } = repo(), mine = firmThreads(L.db.db() as never, other); // the repository itself refuses too
  assert.deepEqual([await mine.open(ref, "x"), await mine.message(ref, "x", "x", "x"), await mine.note(ref, "x", "x"), await mine.outcome(ref, "x", "x", "unreachable", "", "")], [null, "not_found", "not_found", "not_found"]);

  const phone = (await L.store.store.get(lead))!.phone;
  assert.equal((await say(intake, ref, { action: "message", body: `call ${phone}` })).status, 422);
  assert.equal((await say(intake, ref, { action: "message", body: "FAKE question" })).status, 200);
  assert.equal((await say(intake, ref, { action: "note", note: "FAKE private note" })).status, 200);

  const staff = repo().staffThread(L.db.db() as never, lead, ref);
  assert.deepEqual((await repo().staffUnread(L.db.db() as never, "admin1")).filter((x) => x.referralId === ref).map((x) => x.count), [1]);
  assert.equal((await staff.open("admin1"))!.messages.length, 1);
  assert.deepEqual((await repo().staffUnread(L.db.db() as never, "admin1")).filter((x) => x.referralId === ref), []);
  assert.equal(await repo().staffThread(L.db.db() as never, await qualified(), ref).open("admin1"), null, "a referral is read only under its own lead");
  assert.equal(await staff.send("admin1", "FAKE answer"), "ok");
  const unreadFor = async (t: string) => (await (await R.list.GET(as(t))).json()).referrals.find((r: { id: string }) => r.id === ref).unread;
  assert.equal(await unreadFor(owner), 1);
  const seen = await open(owner, ref);
  assert.deepEqual(seen.messages.map((m: { author: string }) => m.author), ["FAKE staff", "FaultFreeClaims"]);
  assert.deepEqual(seen.notes.map((n: { body: string; by: string }) => [n.body, n.by]), [["FAKE private note", "FAKE staff"]]);
  assert.equal(await unreadFor(owner), 0);
  assert.doesNotMatch(JSON.stringify((await staff.open("admin1"))!.messages), /private note/); // notes are the firm's

  assert.equal((await say(owner, ref, { action: "outcome", outcome: "contacted", date: "2001-01-01" })).status, 409);
  assert.equal((await say(owner, ref, { action: "outcome", outcome: "signed", date: day() })).status, 200);
  assert.equal(await status(lead), "signed");
  assert.equal((await say(owner, ref, { action: "outcome", outcome: "unreachable" })).status, 409, "signed is final");
});

test("not signed stays in the firm's list; stop and deletion notices go once; erasure blanks what people typed", async () => {
  const firm = await newFirm("FAKE Notice Firm");
  const owner = await person(firm, "n-owner@example.com", "owner");
  await acceptTerms(owner);
  const lead = await qualified(), ref = await send(lead, firm);
  await say(owner, ref, { action: "acknowledge" });
  await say(owner, ref, { action: "note", note: "FAKE note about the person" });
  const stop = require("../src/lib/messaging/stop-notice") as typeof import("../src/lib/messaging/stop-notice");
  await stop.tellFirmsOfStop(lead, "t");
  await stop.tellFirmsOfStop(lead, "t");
  await stop.tellFirmsOfDeletion(lead, "t");
  assert.deepEqual((await open(owner, ref)).messages.map((m: { body: string }) => m.body), [stop.STOP_NOTICE, stop.DELETION_NOTICE]);
  assert.equal((await say(owner, ref, { action: "outcome", outcome: "not_signed", reason: "no_case" })).status, 200);
  assert.equal((await open(owner, ref)).final, true);

  const { eraseThreadRows, ERASED_MESSAGE } = repo();
  await eraseThreadRows(L.db.db() as never, lead);
  assert.deepEqual((await rows("firmMessages")).filter((m) => m.referralId === ref).map((m) => m.body), [stop.STOP_NOTICE, stop.DELETION_NOTICE, ERASED_MESSAGE]);
  assert.deepEqual((await rows("firmNotes")).filter((n) => n.referralId === ref).map((n) => n.body), [ERASED_MESSAGE]);
});

test("pausing takes back only what nobody answered, blocks new sends, and the firm cannot lift an FFC pause", async () => {
  const firm = await newFirm("FAKE Pause Firm"), other = await newFirm("FAKE Running Firm");
  const owner = await person(firm, "p-owner@example.com", "owner"), intake = await person(firm, "p-intake@example.com", "staff");
  const neighbour = await person(other, "p-other@example.com", "owner");
  await acceptTerms(owner);
  await acceptTerms(neighbour);
  const kept = await qualified(), keptRef = await send(kept, firm), waiting = await qualified(), waitingRef = await send(waiting, firm);
  const theirs = await qualified(), theirRef = await send(theirs, other);
  await say(owner, keptRef, { action: "acknowledge" });

  const flip = (t: string, body: object) => X.receiving.POST(as(t, body));
  assert.equal((await flip(intake, { on: false, reason: "capacity" })).status, 403);
  assert.deepEqual(await (await flip(owner, { on: false, reason: "capacity" })).json(), { ok: true, released: 1 });
  const home = await (await R.list.GET(as(owner))).json();
  assert.deepEqual([home.receiving, home.pausedBy, home.referrals.map((r: { id: string }) => r.id)], [false, "firm", [keptRef]]);
  assert.equal(await status(waiting), "qualified");
  assert.equal((await R.one.GET(as(owner), ctx(waitingRef))).status, 404);
  assert.equal((await (await R.list.GET(as(neighbour))).json()).referrals[0].id, theirRef, "another firm is untouched");
  assert.notEqual(typeof (await L.store.store.refer(waiting, firm, "t", { fields: null, method: "portal", note: "" })), "object");
  assert.equal((await flip(owner, { on: true })).status, 200);
  assert.equal((await (await R.list.GET(as(owner))).json()).receiving, true);

  const router = require("../src/lib/routing/router") as typeof import("../src/lib/routing/router");
  await router.pauseFirm(firm, { by: "ffc", reason: "quality", note: "", resumeOn: "" }, "admin1");
  assert.equal((await flip(owner, { on: true })).status, 403);
  assert.equal((await flip(owner, { on: false, reason: "capacity" })).status, 403);
});
