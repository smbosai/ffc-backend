/* eslint-disable @typescript-eslint/no-require-imports */
const { acceptTerms } = require("./terms-helper");
const { test } = require("node:test");
const assert = require("node:assert/strict");

delete process.env.FFC_LEADS_DATABASE_URL;
const H = { authorization: "Bearer dev-token", "content-type": "application/json" };
const call = async (mod: string, method: string, url: string, body?: unknown, id?: string) => {
  const route = require(mod);
  const res = await route[method](new Request("http://x" + url, { method, headers: H, body: body ? JSON.stringify(body) : undefined }), { params: Promise.resolve({ id }) });
  return { status: res.status, data: await res.json() };
};

test("attorney matching, referral snapshot, status move and outcome", async () => {
  const A = "../src/app/api/v1/attorneys/route", L = "../src/app/api/v1/leads/[id]/route";
  assert.equal((await call(A, "POST", "/api/v1/attorneys", { firm: "X", states: ["Florida"], languages: ["en"] })).status, 422);
  assert.equal((await call(A, "POST", "/api/v1/attorneys", { firm: "X", states: ["TX"], languages: ["en"] })).status, 422); // not a served state
  assert.equal((await call(A, "POST", "/api/v1/attorneys", { firm: "X", states: ["FL"], languages: ["en"], accidentTypes: ["Car accident"] })).status, 422); // must be a slug
  const fl = await call(A, "POST", "/api/v1/attorneys", { firm: "FAKE Firm FL", states: ["FL"], languages: ["en"], accidentTypes: ["car-accidents"] });
  const tx = await call(A, "POST", "/api/v1/attorneys", { firm: "FAKE Firm MS", states: ["MS"], languages: ["es", "en"], allAccidentTypes: true });
  assert.equal(fl.status, 201);
  acceptTerms(fl.data.attorney); acceptTerms(tx.data.attorney);

  // sample-0: FL / Miami / en / Car accident
  const m = await call("../src/app/api/v1/leads/[id]/matches/route", "GET", "/", undefined, "sample-0");
  assert.deepEqual(m.data.attorneys.map((a: { firm: string }) => a.firm), ["FAKE Firm FL"]);
  const m2 = await call("../src/app/api/v1/leads/[id]/matches/route", "GET", "/", undefined, "sample-1"); // now MS / es
  assert.deepEqual(m2.data.attorneys.map((a: { firm: string }) => a.firm), ["FAKE Firm MS"]);

  // qualifier answers: bad value rejected, good value stored
  assert.equal((await call(L, "PATCH", "/", { injured: "maybe" }, "sample-0")).status, 422);
  const q = await call(L, "PATCH", "/", { policeReport: "yes", fault: "no" }, "sample-0");
  assert.equal(q.data.lead.policeReport, "yes");
  assert.ok(q.data.lead.qualifiedAt);

  assert.equal((await call(L, "PATCH", "/", { status: "contacted" }, "sample-0")).status, 200); // only qualified leads can be referred
  assert.equal((await call(L, "PATCH", "/", { status: "qualified" }, "sample-0")).status, 200);
  const R = "../src/app/api/v1/leads/[id]/referrals/route";
  const r = await call(R, "POST", "/", { attorneyId: fl.data.attorney.id, method: "email" }, "sample-0");
  assert.equal(r.status, 201);
  assert.equal(r.data.referral.snapshot.description, undefined); // free text is opt-in
  assert.equal(r.data.referral.snapshot.policeReport, "yes");
  assert.equal(r.data.referral.snapshot.name, "Test Person One");
  assert.equal((await call(L, "GET", "/", undefined, "sample-0")).data.lead.status, "sent_to_attorney");
  assert.equal((await call(R, "POST", "/", { attorneyId: fl.data.attorney.id, fields: ["ssn"] }, "sample-0")).status, 422);
  assert.equal((await call(R, "POST", "/", { attorneyId: "nope" }, "sample-0")).status, 404);

  const o = await call("../src/app/api/v1/referrals/[id]/route", "PATCH", "/", { outcome: "signed" }, r.data.referral.id);
  assert.equal(o.data.referral.outcome, "signed");
  assert.equal((await call("../src/app/api/v1/referrals/[id]/route", "PATCH", "/", { outcome: "x" }, r.data.referral.id)).status, 422);
  void tx;
});

test("agents cannot create or change attorney clients; admins can; /me reports the role", async () => {
  const as = async (token: string, mod: string, method: string, url: string, body?: unknown, id?: string) => {
    const res = await require(mod)[method](new Request("http://x" + url, { method, headers: { authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined }), { params: Promise.resolve({ id }) });
    return res.status;
  };
  const A = "../src/app/api/v1/attorneys/route", AI = "../src/app/api/v1/attorneys/[id]/route";
  const firm = { firm: "FAKE Role Firm", states: ["FL"], languages: ["en"], allAccidentTypes: true };
  assert.equal(await as("dev-agent-token", A, "POST", "/", firm), 403);
  assert.equal(await as("dev-agent-token", A, "GET", "/"), 200);
  assert.equal(await as("dev-agent-token", AI, "PATCH", "/", { active: false }, "x"), 403);
  assert.equal(await as("dev-token", A, "POST", "/", firm), 201);
  assert.equal(await as("dev-agent-token", "../src/app/api/v1/me/route", "GET", "/"), 200);
});

test("referral refused (409) when the lead already has a lawyer, or the firm is paused or does not cover the lead", async () => {
  const A = "../src/app/api/v1/attorneys/route", AI = "../src/app/api/v1/attorneys/[id]/route", R = "../src/app/api/v1/leads/[id]/referrals/route";
  const live = await call(A, "POST", "/api/v1/attorneys", { firm: "FAKE Live FL", states: ["FL"], languages: ["en"], allAccidentTypes: true });
  const paused = await call(A, "POST", "/api/v1/attorneys", { firm: "FAKE Paused FL", states: ["FL"], languages: ["en"], allAccidentTypes: true });
  await call(AI, "PATCH", "/", { active: false }, paused.data.attorney.id);
  const far = await call(A, "POST", "/api/v1/attorneys", { firm: "FAKE LA only", states: ["LA"], languages: ["en"], allAccidentTypes: true });
  for (const f of [live, paused, far]) acceptTerms(f.data.attorney);

  // sample-5: FL / en but already represented
  const rep = await call(R, "POST", "/", { attorneyId: live.data.attorney.id }, "sample-5");
  assert.deepEqual([rep.status, rep.data.error], [409, "already_represented"]);
  // sample-3: FL / en / not represented
  const p = await call(R, "POST", "/", { attorneyId: paused.data.attorney.id }, "sample-3");
  assert.deepEqual([p.status, p.data.error], [409, "attorney_inactive"]);
  const f = await call(R, "POST", "/", { attorneyId: far.data.attorney.id }, "sample-3");
  assert.deepEqual([f.status, f.data.error], [409, "attorney_not_a_match"]);
  assert.equal((await call(R, "GET", "/", undefined, "sample-3")).data.referrals.length, 0); // nothing was recorded
  assert.equal((await call(R, "POST", "/", { attorneyId: live.data.attorney.id }, "sample-3")).status, 201);
});

test("staff management is admin only, and needs the database", async () => {
  const call2 = async (token: string, mod: string, method: string, body?: unknown) =>
    (await require(mod)[method](new Request("http://x/", { method, headers: { authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined }), { params: Promise.resolve({ id: "x" }) })).status;
  const S = "../src/app/api/v1/staff/route", SI = "../src/app/api/v1/staff/[id]/route";
  assert.equal(await call2("dev-agent-token", S, "GET"), 403);
  assert.equal(await call2("dev-agent-token", S, "POST", { email: "a@b.test", name: "A" }), 403);
  assert.equal(await call2("dev-agent-token", SI, "PATCH", { role: "admin" }), 403);
  assert.equal(await call2("nope", S, "GET"), 401);
  assert.equal(await call2("dev-token", S, "GET"), 501); // admin, but no database in in-memory mode
});
