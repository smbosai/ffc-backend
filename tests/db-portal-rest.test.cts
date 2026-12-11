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
let X: { receiving: Route; members: Route; member: { PATCH: Route["GET"] }; reset: Route; adminReset: Route; devices: Route };
let R: { list: Route; one: Route; billing: Route; alerts: { GET: Route["GET"] }; members: { GET: Route["GET"] } };
let L: { db: typeof import("../src/db"); schema: typeof import("../src/db/schema"); store: typeof import("../src/lib/store") };

before(async () => {
  const { testDb } = require("./pg-helper") as typeof import("./pg-helper");
  const dbModule = require("../src/db") as typeof import("../src/db");
  dbModule.useTestDb((await testDb()).db);
  L = { db: dbModule, schema: require("../src/db/schema"), store: require("../src/lib/store") };
  X = {
    receiving: require("../src/app/api/v1/practice/receiving/route"), members: require("../src/app/api/v1/practice/members/route"), member: require("../src/app/api/v1/practice/members/[id]/route"),
    reset: require("../src/app/api/v1/practice/members/[id]/reset-password/route"), adminReset: require("../src/app/api/v1/attorneys/[id]/members/[memberId]/reset-password/route"), devices: require("../src/app/api/v1/practice/devices/route"),
  };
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

  const { ERASED_MESSAGE } = repo();
  await L.store.store.eraseLead(lead, "admin1", { requestedBy: "person", channel: "email", verification: "known_phone", note: "", neverContact: false } as never);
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

const idOf = async (email: string) => {
  const { eq } = require("drizzle-orm") as typeof import("drizzle-orm");
  return (await L.db.db().select().from(L.schema.user).where(eq(L.schema.user.email, email)))[0];
};
const patch = async (token: string, id: string, active: boolean) => (await X.member.PATCH(as(token, { active }), ctx(id))).status;
/** Runs with email "working": the one outgoing request is caught here and kept. */
async function withMail<T>(ok: boolean, run: (sent: { to: string; text: string }[]) => Promise<T>) {
  const sent: { to: string; text: string }[] = [], real = globalThis.fetch;
  Object.assign(process.env, { MAILGUN_API_KEY: "test-not-a-key", FFC_ACCOUNT_EMAIL_FROM: "accounts@example.com" });
  globalThis.fetch = (async (_: unknown, init: RequestInit) => { const b = Object.fromEntries(init.body as URLSearchParams); sent.push({ to: String(b.to), text: b.text }); return Response.json({ id: "m" }, { status: ok ? 200 : 500 }); }) as typeof fetch;
  try { return await run(sent); } finally { globalThis.fetch = real; delete process.env.MAILGUN_API_KEY; delete process.env.FFC_ACCOUNT_EMAIL_FROM; }
}

test("an owner manages only their own team, invites only by email, and a firm keeps one owner", async () => {
  const firm = await newFirm("FAKE Team Firm"), other = await newFirm("FAKE Rival Firm");
  const owner = await person(firm, "team-owner@example.com", "owner"), intake = await person(firm, "team-intake@example.com", "staff");
  const rival = await person(other, "rival-owner@example.com", "owner");
  const [boss, junior, foreign] = await Promise.all(["team-owner@example.com", "team-intake@example.com", "rival-owner@example.com"].map(idOf));

  assert.equal((await X.members.GET(as(intake))).status, 403);
  const list = (await (await X.members.GET(as(owner))).json()).members.map((m: { email: string }) => m.email).sort();
  assert.deepEqual(list, ["team-intake@example.com", "team-owner@example.com"]);

  const invite = (t: string, email: string, role = "staff") => X.members.POST(as(t, { email, name: "FAKE New", role }));
  const before = (await L.db.db().select().from(L.schema.verification)).length;
  const refused = await invite(owner, "new@example.com");
  assert.deepEqual([refused.status, await refused.json()], [503, { ok: false, error: "mail_unavailable" }]); // no link is ever handed to the owner
  assert.equal((await L.db.db().select().from(L.schema.verification)).length, before);
  await withMail(true, async (sent) => {
    assert.equal((await invite(owner, "new@example.com", "admin")).status, 422, "never an FFC role");
    assert.equal((await invite(owner, "new@example.com")).status, 201);
    const token = sent[0].text.match(/invite#([\w-]+)/)![1];
    const { acceptFirmInvite } = require("../src/lib/practice/db-invites") as typeof import("../src/lib/practice/db-invites");
    assert.equal(await acceptFirmInvite(token, PASSWORD), "ok");
  });
  const joined = await idOf("new@example.com");
  assert.deepEqual([joined.role, joined.firmId, joined.firmRole, joined.emailVerified], ["firm", firm, "staff", true]);

  assert.equal(await patch(owner, foreign.id, false), 404);
  assert.equal(await patch(rival, junior.id, false), 404);
  assert.equal(await patch(intake, boss.id, false), 403);
  assert.equal(await patch(owner, boss.id, false), 409, "the last owner stays");
  assert.equal(await patch(owner, junior.id, false), 200);
  assert.equal((await R.list.GET(as(intake))).status, 401);
  // An owner who is removed cannot come back through an invite they sent before.
  const second = await person(firm, "team-second@example.com", "owner");
  await withMail(true, async (sent) => {
    assert.equal((await invite(second, "spare@example.com", "owner")).status, 201);
    assert.equal(await patch(owner, (await idOf("team-second@example.com")).id, false), 200);
    const { acceptFirmInvite } = require("../src/lib/practice/db-invites") as typeof import("../src/lib/practice/db-invites");
    assert.equal(await acceptFirmInvite(sent[0].text.match(/invite#([\w-]+)/)![1], PASSWORD), "gone");
  });
  assert.equal((await idOf("rival-owner@example.com")).active, true);
});

test("password reset: owners for their team, FFC for owners; nothing changes unless the email went out", async () => {
  const firm = await newFirm("FAKE Reset Firm"), other = await newFirm("FAKE Far Firm");
  const owner = await person(firm, "r-owner@example.com", "owner"), intake = await person(firm, "r-intake@example.com", "staff");
  const rival = await person(other, "r-rival@example.com", "owner");
  const [boss, junior] = await Promise.all(["r-owner@example.com", "r-intake@example.com"].map(idOf));
  const { eq } = require("drizzle-orm") as typeof import("drizzle-orm");
  const reset = (t: string, id: string) => X.reset.POST(as(t, {}), ctx(id));
  const signsIn = async (email: string, password = PASSWORD) => {
    const { getAuth } = require("../src/lib/auth") as typeof import("../src/lib/auth");
    return getAuth().api.signInEmail({ body: { email, password } }).then(() => true, () => false);
  };

  assert.equal((await reset(owner, junior.id)).status, 409, "an unconfirmed address is FFC's to handle");
  await L.db.db().update(L.schema.user).set({ emailVerified: true }).where(eq(L.schema.user.id, junior.id));
  assert.equal((await reset(owner, junior.id)).status, 503); // email off
  await withMail(false, async () => assert.equal((await reset(owner, junior.id)).status, 503));
  assert.equal((await R.list.GET(as(intake))).status, 200, "still signed in");
  assert.equal(await signsIn("r-intake@example.com"), true);

  await withMail(true, async (sent) => {
    assert.equal((await reset(intake, junior.id)).status, 403);
    assert.equal((await reset(rival, junior.id)).status, 404);
    assert.equal((await reset(owner, boss.id)).status, 409);
    assert.equal(sent.length, 0);
    const res = await reset(owner, junior.id);
    assert.deepEqual(await res.json(), { ok: true });
    assert.equal(sent[0].to, "r-intake@example.com");
    assert.equal((await R.list.GET(as(intake))).status, 401);
    assert.equal(await signsIn("r-intake@example.com"), false);
    const token = sent[0].text.match(/\/account\/reset\?firm#([\w-]+)/)![1];
    const { getAuth } = require("../src/lib/auth") as typeof import("../src/lib/auth");
    await getAuth().api.resetPassword({ body: { token, newPassword: "another-password-456" } });
    assert.equal(await signsIn("r-intake@example.com", "another-password-456"), true);
  });
  const trail = (await L.db.db().select().from(L.schema.auditEvents)).filter((e) => (e.detail as { memberId?: string }).memberId === junior.id).map((e) => [e.action, e.actor]);
  assert.ok(trail.some(([a, who]) => a === "practice.password_reset" && who === `practice:${boss.id}`));
  assert.ok(trail.some(([a]) => a === "practice.password_changed"));
  assert.equal((await X.adminReset.POST(as(owner, {}), { params: Promise.resolve({ id: firm, memberId: boss.id }) } as never)).status, 401, "a firm token is not an admin");
});

test("each person sees and signs out only their own devices", async () => {
  const firm = await newFirm("FAKE Device Firm");
  const first = await person(firm, "d-owner@example.com", "owner"), colleague = await person(firm, "d-intake@example.com", "staff");
  const { getAuth } = require("../src/lib/auth") as typeof import("../src/lib/auth");
  const { eq } = require("drizzle-orm") as typeof import("drizzle-orm");
  const boss = await idOf("d-owner@example.com");
  await L.db.db().update(L.schema.user).set({ twoFactorEnabled: false }).where(eq(L.schema.user.id, boss.id));
  const second = (await getAuth().api.signInEmail({ body: { email: "d-owner@example.com", password: PASSWORD }, returnHeaders: true })).headers.get("set-auth-token")!;
  await L.db.db().update(L.schema.user).set({ twoFactorEnabled: true }).where(eq(L.schema.user.id, boss.id));

  const devices = async (t: string) => (await (await X.devices.GET(as(t))).json()).devices as { current: boolean }[];
  assert.deepEqual((await devices(first)).map((d) => d.current).sort(), [false, true]);
  assert.equal((await devices(colleague)).length, 1);
  assert.equal((await X.devices.POST(as(first, {}))).status, 200);
  assert.deepEqual((await devices(first)).map((d) => d.current), [true]);
  assert.equal((await X.devices.GET(as(second))).status, 401);
  assert.equal((await devices(colleague)).length, 1, "a colleague stays signed in");
});

test("disputes: only the firm's own owner, once, no contact details; FFC adjusts with a new row; erasure blanks the words", async () => {
  const firm = await newFirm("FAKE Dispute Firm"), other = await newFirm("FAKE Onlooker Firm");
  const owner = await person(firm, "b-owner@example.com", "owner"), intake = await person(firm, "b-intake@example.com", "staff");
  const onlooker = await person(other, "b-other@example.com", "owner");
  await acceptTerms(owner);
  await acceptTerms(onlooker);
  const lead = await qualified(), ref = await send(lead, firm);
  await say(owner, ref, { action: "acknowledge" });
  const ledger = async () => (await (await R.billing.GET(as(owner))).json()).ledger as { id: string; type: string; status: string; amountCents: number; dispute: { note: string; resolution: string } | null }[];
  const [fee] = await ledger();
  assert.deepEqual([fee.type, fee.status, fee.amountCents], ["lead_fee", "accrued", 10000]);
  const dispute = (t: string, note = "FAKE this was not a real case", chargeId = fee.id) => R.billing.POST(as(t, { action: "dispute", chargeId, note }));

  assert.equal((await dispute(onlooker)).status, 404);
  assert.equal((await dispute(intake)).status, 403);
  assert.equal((await dispute(owner, "x", "not-an-id")).status, 404);
  assert.equal((await dispute(owner, `call ${(await L.store.store.get(lead))!.phone}`)).status, 422);
  assert.equal((await dispute(owner)).status, 200);
  assert.equal((await dispute(owner)).status, 409);

  const D = require("../src/lib/repo/disputes") as typeof import("../src/lib/repo/disputes");
  const plain = L.db.db() as never;
  assert.deepEqual((await D.openDisputes(plain)).rows.filter((x) => x.attorneyId === firm).map((x) => x.amountCents), [10000]);
  assert.equal(await D.resolveDispute(plain, other, fee.id, "void", 0, "", "admin1"), "not_found", "the firm in the address must own the charge");
  assert.equal(await D.resolveDispute(plain, firm, fee.id, "adjust", 10000, "", "admin1"), "bad_amount");
  assert.equal(await D.resolveDispute(plain, firm, fee.id, "adjust", 4000, "FAKE agreed", "admin1"), "ok");
  assert.deepEqual((await ledger()).map((c) => [c.type, c.amountCents]).sort(), [["adjustment", -6000], ["lead_fee", 10000]]);

  await L.store.store.eraseLead(lead, "admin1", { requestedBy: "person", channel: "email", verification: "known_phone", note: "", neverContact: false } as never);
  const after = (await ledger()).find((c) => c.type === "lead_fee")!;
  assert.deepEqual([after.dispute!.note, after.dispute!.resolution, after.amountCents], [repo().ERASED_MESSAGE, "adjusted", 10000]);
});

test("alert settings are one's own, and an alert link opens once, for its member, only the firm's own referral", async () => {
  const firm = await newFirm("FAKE Alert Firm"), other = await newFirm("FAKE Alert Other");
  const owner = await person(firm, "a-owner@example.com", "owner"), intake = await person(firm, "a-intake@example.com", "staff");
  const stranger = await person(other, "a-other@example.com", "owner");
  const alerts = require("../src/app/api/v1/practice/alerts/route") as Route, openRoute = require("../src/app/api/v1/practice/open/route") as Route;
  const { DEFAULT_PREFS } = require("../src/lib/alerts/prefs") as typeof import("../src/lib/alerts/prefs");
  const prefs = async (t: string) => (await (await alerts.GET(as(t))).json()).prefs;
  assert.equal((await alerts.POST(as(owner, { ...DEFAULT_PREFS, email: false }))).status, 200);
  assert.equal((await prefs(owner)).email, false);
  assert.equal((await prefs(intake)).email, DEFAULT_PREFS.email, "a colleague's settings are their own");

  await acceptTerms(owner);
  const ref = await send(await qualified(), firm);
  process.env.FFC_ALERT_LINK_SECRET = "test-only-link-secret";
  const { makeLink } = require("../src/lib/alerts/links") as typeof import("../src/lib/alerts/links");
  const boss = (await idOf("a-owner@example.com")).id, outsider = (await idOf("a-other@example.com")).id;
  const token = (member: string) => makeLink(ref, member).split("#o=")[1];
  const tap = async (t: string, value: string) => (await openRoute.POST(as(t, { token: value }))).status;
  const mine = token(boss);
  assert.equal(await tap(intake, mine), 410, "made for someone else");
  assert.equal(await tap(owner, mine), 200);
  assert.equal(await tap(owner, mine), 410, "used once");
  assert.equal(await tap(stranger, token(outsider)), 410, "another firm's referral opens nothing");
  assert.equal((await (await R.one.GET(as(owner), ctx(ref))).json()).referral.contact, null, "opening a link acknowledges nothing");
  delete process.env.FFC_ALERT_LINK_SECRET;
});

test("follow-ups: one reminder per step, quiet once the firm speaks, stopped by a final answer or a pause", async () => {
  const firm = await newFirm("FAKE Followup Firm");
  const owner = await person(firm, "f-owner@example.com", "owner");
  await acceptTerms(owner);
  const lead = await qualified(), ref = await send(lead, firm), waiting = await send(await qualified(), firm);
  await say(owner, ref, { action: "acknowledge" });
  const F = require("../src/lib/repo/followups") as typeof import("../src/lib/repo/followups");
  const plain = L.db.db() as never, now = Date.now(), at = (hours: number) => now + hours * 3600_000;
  const late = async (hours: number) => (await F.overdueDb(plain, at(hours))).filter((x) => x.referralId === ref || x.referralId === waiting);
  const reminders = async () => (await rows("firmMessages")).filter((m) => m.referralId === ref && m.body.startsWith("How is this lead")).length;
  const sweep = (hours: number) => F.sweepFollowUpsDb(plain, at(hours));

  await sweep(47);
  assert.equal(await reminders(), 0);
  assert.deepEqual(await late(47), []);
  await Promise.all([sweep(49), sweep(49)]); // two runners that both saw it due: only one claims the step
  await sweep(50);
  assert.equal(await reminders(), 1, "once per step");
  assert.deepEqual((await late(49)).map((x) => [x.referralId, x.daysSinceAck]), [[ref, 2]], "the unacknowledged one is not a follow-up");
  assert.equal(await F.nudgeDb(plain, ref, "admin1", at(49)), "ok");
  assert.equal(await F.nudgeDb(plain, ref, "admin1", at(50)), "too_soon");
  assert.equal(await F.nudgeDb(plain, waiting, "admin1", at(50)), "not_found");

  const { eq } = require("drizzle-orm") as typeof import("drizzle-orm");
  assert.equal((await say(owner, ref, { action: "message", body: "FAKE still trying" })).status, 200);
  await L.db.db().update(L.schema.firmMessages).set({ at: new Date(at(60)) }).where(eq(L.schema.firmMessages.body, "FAKE still trying"));
  assert.deepEqual(await late(70), [], "the firm has spoken since the reminder came due");
  assert.equal((await late(8 * 24)).length, 1, "late again at the next step");

  const router = require("../src/lib/routing/router") as typeof import("../src/lib/routing/router");
  await router.pauseFirm(firm, { by: "firm", reason: "capacity", note: "", resumeOn: "" }, "t");
  await sweep(8 * 24);
  assert.equal(await reminders(), 1);
  assert.deepEqual(await late(8 * 24), []);
  await router.resumeFirm(firm, "t");
  await sweep(8 * 24);
  assert.equal(await reminders(), 2);
  assert.equal((await say(owner, ref, { action: "outcome", outcome: "not_signed", reason: "no_case" })).status, 200);
  await sweep(31 * 24);
  assert.equal(await reminders(), 2);
  assert.deepEqual(await late(31 * 24), []);
});
