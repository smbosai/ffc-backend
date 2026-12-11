// Firm people and staff share one sign-in system, so this signs in for real (Better Auth on an in-memory Postgres) as a
// firm owner and tries EVERY staff route. Environment first: the store and auth are chosen when first imported.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { before, test } from "node:test";

Object.assign(process.env, { FFC_LEADS_DATABASE_URL: "postgres://test:test@localhost:1/test", FFC_LEADS_AUTH_SECRET: "test-only-secret-test-only-secret-1234", FFC_LEADS_AUTH_URL: "http://localhost:3000" });

const PASSWORD = "firm-password-123";
const root = join(__dirname, "..");
const files = (dir: string, name: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p, name) : n === name ? [p] : []; });
/* eslint-disable @typescript-eslint/no-require-imports -- loaded after the environment is set */
type Lib = {
  db: typeof import("../src/db"); schema: typeof import("../src/db/schema"); auth: typeof import("../src/lib/auth"); firm: typeof import("../src/lib/firm-users");
  staff: typeof import("../src/lib/staff"); store: typeof import("../src/lib/store");
};
let L: Lib, firmId = "", firmUser = "", firmToken = "", agentToken = "";

const signIn = async (email: string) => {
  const res = await L.auth.getAuth().api.signInEmail({ body: { email, password: PASSWORD }, returnHeaders: true });
  return res.headers.get("set-auth-token")!;
};
// As if the person had set up their authenticator (two-factor.test.cts covers the real steps).
const finishTwoStep = async (...emails: string[]) => {
  const { inArray } = require("drizzle-orm") as typeof import("drizzle-orm");
  await L.db.db().update(L.schema.user).set({ twoFactorEnabled: true }).where(inArray(L.schema.user.email, emails));
};
const as = (token: string, method = "GET", body?: unknown) =>
  new Request("http://localhost:3000/x", { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify(body ?? {}) });

before(async () => {
  const { testDb } = require("./pg-helper") as typeof import("./pg-helper");
  const { db } = await testDb();
  const dbModule = require("../src/db") as Lib["db"];
  dbModule.useTestDb(db);
  L = { db: dbModule, schema: require("../src/db/schema"), auth: require("../src/lib/auth"), firm: require("../src/lib/firm-users"), staff: require("../src/lib/staff"), store: require("../src/lib/store") };
  const [a] = await db.insert(L.schema.attorneys).values({ firm: "FAKE Firm", states: ["FL"], languages: ["en"] }).returning();
  firmId = a.id;
  firmUser = ((await L.firm.createFirmUser({ firmId, email: "owner@example.com", name: "FAKE Owner", role: "owner", password: PASSWORD })) as { id: string }).id;
  const agent = await L.auth.makeAuth({ allowSignUp: true }).api.signUpEmail({ body: { email: "agent@example.com", name: "FAKE Agent", password: PASSWORD } });
  await L.staff.makeStaff(agent.user.id, "agent");
  firmToken = await signIn("owner@example.com");
  agentToken = await signIn("agent@example.com");
  await finishTwoStep("owner@example.com", "agent@example.com");
});

test("the tokens work, so a refusal below means something", async () => {
  const { requireStaff } = require("../src/lib/session") as typeof import("../src/lib/session");
  assert.equal((await requireStaff(as(agentToken)))?.role, "agent");
  assert.deepEqual(await L.firm.requireFirmUser(as(firmToken)), { kind: "practice", memberId: firmUser, practiceId: firmId, memberRole: "owner" });
  assert.equal(await L.firm.requireFirmUser(as(agentToken)), null);
});

test("a signed-in firm owner is refused by every staff API route", async () => {
  const { requireStaff } = require("../src/lib/session") as typeof import("../src/lib/session");
  assert.equal(await requireStaff(as(firmToken)), null);
  const routes = files(join(root, "src/app/api/v1"), "route.ts");
  // Not staff routes: sign-in, invites, the firm's own area, the scheduler, the webhooks, and /health (public: up or down only).
  const notStaff = /^(practice\/|cron\/|billing\/webhook\/|webhooks\/|health\/)/;
  let tried = 0;
  for (const file of routes) {
    const name = relative(join(root, "src/app/api/v1"), file);
    if (notStaff.test(name)) continue;
    const mod = require(file) as Record<string, (r: Request, c: unknown) => Promise<Response>>;
    for (const method of ["GET", "POST", "PATCH", "PUT", "DELETE"]) {
      if (!mod[method]) continue;
      const res = await mod[method](as(firmToken, method), { params: Promise.resolve({ id: firmId, referralId: firmId }) });
      assert.ok([401, 403, 404].includes(res.status), `${method} ${name} answered ${res.status}`);
      if (res.status === 404) assert.equal((await mod[method](as("not-a-token", method), { params: Promise.resolve({ id: firmId, referralId: firmId }) })).status, 404, `${method} ${name}: 404 must not depend on who asks`);
      tried++;
    }
  }
  assert.ok(tried > 40, `only ${tried} handlers tried`);
});

test("no staff page reads data on the server, so the APIs are the wall", () => {
  const server = files(join(root, "src/app"), "page.tsx").concat(files(join(root, "src/app"), "layout.tsx"))
    .filter((f) => /from "@\/(db|lib\/(store|staff|auth|practice\/store))["/]/.test(readFileSync(f, "utf8"))).map((f) => relative(root, f));
  assert.deepEqual(server.filter((f) => !f.startsWith("src/app/practice/")), []);
});

test("staff tools cannot list, promote, switch or reset a firm account", async () => {
  assert.deepEqual((await L.staff.listStaff()).map((s) => s.email), ["agent@example.com"]);
  assert.equal(await L.staff.changeRoleById(firmUser, "admin", "t"), "not_found");
  assert.equal(await L.staff.changeRole("owner@example.com", "agent", "t"), "not_found");
  assert.equal(await L.staff.setActive(firmUser, false, "t", "t"), "not_found");
  assert.equal(await L.staff.resetPassword(firmUser, "t"), null);
  await L.staff.makeStaff(firmUser, "admin"); // only ever fills a brand-new account
  assert.equal((await L.firm.requireFirmUser(as(firmToken)))?.practiceId, firmId);
});

test("an account has no access until it is given a role, and cannot give itself one", async () => {
  const { requireStaff } = require("../src/lib/session") as typeof import("../src/lib/session");
  await L.auth.makeAuth({ allowSignUp: true }).api.signUpEmail({ body: { email: "nobody@example.com", name: "FAKE Nobody", password: PASSWORD } });
  const token = await signIn("nobody@example.com");
  assert.equal(await requireStaff(as(token)), null);
  assert.equal(await L.firm.requireFirmUser(as(token)), null);
  // Whether the library errors or ignores the field, what is stored must not change.
  const row = async (email: string) => (await L.db.db().select().from(L.schema.user)).filter((u) => u.email === email).map((u) => [u.role, u.firmId, u.firmRole]);
  for (const body of [{ role: "admin" }, { firmId: "00000000-0000-4000-8000-000000000009" }, { firmRole: "staff" }]) {
    await L.auth.getAuth().api.updateUser({ headers: as(firmToken).headers, body: body as never }).catch(() => {});
    await L.auth.getAuth().api.updateUser({ headers: as(token).headers, body: body as never }).catch(() => {});
  }
  await L.auth.makeAuth({ allowSignUp: true }).api.signUpEmail({ body: { email: "sneaky@example.com", name: "x", password: PASSWORD, role: "admin" } as never }).catch(() => {});
  assert.deepEqual(await row("owner@example.com"), [["firm", firmId, "owner"]]);
  assert.deepEqual(await row("nobody@example.com"), [["none", null, null]]);
  assert.ok((await row("sneaky@example.com")).every(([role]) => role === "none"));
  const { db } = L.db;
  await assert.rejects(Promise.resolve(db().update(L.schema.user).set({ role: "admin" }).where(require("drizzle-orm").eq(L.schema.user.id, firmUser)))); // a firm id with a staff role
});

test("switching a firm off signs its people out and keeps them out", async () => {
  await L.store.store.updateAttorney(firmId, { active: false }, "t");
  assert.equal(await L.firm.requireFirmUser(as(firmToken)), null);
  assert.equal((await L.db.db().select().from(L.schema.session).where(require("drizzle-orm").eq(L.schema.session.userId, firmUser))).length, 0);
});

test("staff creation sets admin or agent explicitly", async () => {
  for (const role of ["admin", "agent"] as const) {
    const made = await L.staff.createStaff({ email: `new-${role}@example.com`, name: "FAKE New", role }, "t");
    assert.ok(made.ok);
    assert.deepEqual((await L.db.db().select().from(L.schema.user)).filter((u) => u.id === (made as { id: string }).id).map((u) => [u.role, u.mustChangePassword, u.firmId]), [[role, true, null]]);
  }
});

test("an account with no role is refused everywhere: staff routes and the firm portal", async () => {
  await L.auth.makeAuth({ allowSignUp: true }).api.signUpEmail({ body: { email: "norole@example.com", name: "FAKE No Role", password: PASSWORD } });
  const token = await signIn("norole@example.com");
  await finishTwoStep("norole@example.com"); // so only the missing role refuses it
  const { requireStaff } = require("../src/lib/session") as typeof import("../src/lib/session");
  const { requirePractice } = require("../src/lib/practice/store") as typeof import("../src/lib/practice/store");
  assert.deepEqual([await requireStaff(as(token)), await requirePractice(as(token)), await L.firm.requireFirmUser(as(token))], [null, null, null]);
  for (const file of files(join(root, "src/app/api/v1"), "route.ts")) {
    const name = relative(join(root, "src/app/api/v1"), file);
    if (/^(cron\/|billing\/webhook\/|webhooks\/|health\/)/.test(name)) continue; // secrets and signatures, not accounts; health is public
    const mod = require(file) as Record<string, (r: Request, c: unknown) => Promise<Response>>;
    for (const method of ["GET", "POST", "PATCH", "PUT", "DELETE"]) {
      if (!mod[method]) continue;
      const res = await mod[method](as(token, method), { params: Promise.resolve({ id: firmId, referralId: firmId }) });
      assert.ok(res.status >= 400, `${method} ${name} answered ${res.status}`);
    }
  }
});

test("a firm password alone opens nothing: set up two-step sign-in first", async () => {
  const { unauthorized } = require("../src/lib/session") as typeof import("../src/lib/session");
  const { eq } = require("drizzle-orm") as typeof import("drizzle-orm");
  const [a] = await L.db.db().insert(L.schema.attorneys).values({ firm: "FAKE Setup Firm", states: ["FL"], languages: ["en"] }).returning();
  const made = (await L.firm.createFirmUser({ firmId: a.id, email: "setup@example.com", name: "FAKE", role: "staff", password: PASSWORD })) as { id: string };
  const token = await signIn("setup@example.com");
  const set = (v: { twoFactorEnabled?: boolean; mustChangePassword?: boolean }) => L.db.db().update(L.schema.user).set(v).where(eq(L.schema.user.id, made.id));
  const refused = async (error: string) => {
    const req = as(token);
    assert.equal(await L.firm.requireFirmUser(req), null);
    const res = unauthorized(req);
    assert.deepEqual([res.status, (await res.json()).error], [403, error]);
  };
  await refused("two_factor_required");
  assert.equal((await L.firm.requireFirmUser(as(token), { allowSetup: true }))?.practiceId, a.id);
  await set({ twoFactorEnabled: true, mustChangePassword: true });
  await refused("password_change_required");
  await set({ mustChangePassword: false });
  assert.equal((await L.firm.requireFirmUser(as(token)))?.memberRole, "staff");
  assert.equal(await L.staff.resetTwoFactor(made.id, "t", "someone-else"), "not_found"); // staff tools leave firm accounts alone
});

test("a half-made firm account never blocks the email", async () => {
  const { eq } = require("drizzle-orm") as typeof import("drizzle-orm");
  const byEmail = async (email: string) => L.db.db().select().from(L.schema.user).where(eq(L.schema.user.email, email));
  const i = { email: "retry@example.com", name: "FAKE", role: "owner" as const, password: PASSWORD };
  // The second step fails (no such firm): the account is removed again.
  await assert.rejects(L.firm.createFirmUser({ ...i, firmId: "00000000-0000-4000-8000-000000000009" }));
  assert.deepEqual(await byEmail(i.email), []);
  // A crash between the two steps left a "none" account: the retry replaces it.
  await L.auth.makeAuth({ allowSignUp: true }).api.signUpEmail({ body: { email: i.email, name: "left over", password: "another-password-123" } });
  const [a] = await L.db.db().insert(L.schema.attorneys).values({ firm: "FAKE Retry Firm", states: ["FL"], languages: ["en"] }).returning();
  assert.notEqual(await L.firm.createFirmUser({ ...i, firmId: a.id }), "exists");
  assert.deepEqual((await byEmail(i.email)).map((u) => [u.role, u.firmId]), [["firm", a.id]]);
  assert.ok(await signIn(i.email));
  assert.equal(await L.firm.createFirmUser({ ...i, firmId: a.id }), "exists");
});
