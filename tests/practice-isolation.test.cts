// Tenant isolation: a practice user reaches ONLY leads referred to their own firm. Written before the code.
import { firmSignIn } from "./practice-helper";
import { acceptTerms } from "./terms-helper";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
delete process.env.FFC_LEADS_DATABASE_URL;
import { store } from "../src/lib/store";
import { POST as login } from "../src/app/api/v1/practice/login/route";
import { GET as list } from "../src/app/api/v1/practice/referrals/route";
import { GET as one, POST as act } from "../src/app/api/v1/practice/referrals/[id]/route";
import { GET as members, POST as invite } from "../src/app/api/v1/practice/members/route";
import { PATCH as setMember } from "../src/app/api/v1/practice/members/[id]/route";
import { POST as accept } from "../src/app/api/v1/practice/invites/accept/route";
import * as cronRoute from "../src/app/api/v1/cron/sweep/route";
import { createFirstOwner } from "../src/lib/practice/store";
import { GET as staffLeads } from "../src/app/api/v1/leads/route";
import { GET as staffLead, PATCH as staffPatch } from "../src/app/api/v1/leads/[id]/route";
import { PATCH as firmPatch } from "../src/app/api/v1/attorneys/[id]/route";
import { processLead, setProfile, sweep } from "../src/lib/routing/router";

type Ctx = never;
const ctx = (id: string) => ({ params: Promise.resolve({ id }) }) as Ctx;
const req = (token: string, method = "GET", body?: unknown, url = "http://x/api/v1/practice") =>
  new Request(url, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const json = async (r: Response) => ({ status: r.status, body: await r.json() });
const PASSWORD = "sample-password-1";
const signIn = async (email: string, password = PASSWORD) => json(await login(new Request("http://x/", { method: "POST", body: JSON.stringify({ email, password }) })));
const today = new Date().toISOString().slice(0, 10);

// Each fake person gets their own number and email: the same ones would link them into one case.
let people = 0;
const newLead = async (state: string, name: string) => store.create({
  name, phone: `555019${1000 + ++people}`, email: `secret-person${people}@example.com`, bestTime: "", accidentType: "Car Accidents", date: today, where: "123 Private Street", description: "private story",
  policeReport: "", injured: "yes", treatment: "yes", fault: "no", represented: "no", otherPartyType: "company", otherPartyCompany: "FAKE Secret Trucking", consentVersion: "2026-12-v1", consentText: "FAKE",
  source: { url: "", state, city: "", practice: "car-accidents", lang: "en", utm: {} },
}, "website", { ip: "", userAgent: "" });
const makeFirm = async (name: string, states: string[]) => {
  const a = acceptTerms(await store.createAttorney({ firm: name, contactName: "x", phone: "5550100191", email: "f@example.com", states, cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "" }, "t"));
  setProfile(a.id, { capacity: 20, licenseVerified: true });
  return a;
};

// Two firms in two states; each gets one lead by auto-assignment. Members join through real invites.
const world = (async () => {
  const A = await makeFirm("FAKE Firm A", ["FL"]), B = await makeFirm("FAKE Firm B", ["GA"]);
  const join = async (firmId: string, email: string) => {
    const t = await createFirstOwner(firmId, email, "FAKE Owner", "staff-1");
    assert.equal((await accept(req("", "POST", { token: t, password: PASSWORD }))).status, 201);
    return (await firmSignIn(email, PASSWORD))!.token;
  };
  const a = await join(A.id, "owner-a@example.com"), b = await join(B.id, "owner-b@example.com");
  const la = await newLead("FL", "FAKE Alpha Person"), lb = await newLead("GA", "FAKE Bravo Person");
  await processLead(la.id); await processLead(lb.id);
  const ra = (await store.referrals(la.id))[0].id, rb = (await store.referrals(lb.id))[0].id;
  return { A, B, a, b, la, lb, ra, rb };
})();

test("each firm lists only its own referral, and nothing identifying before acknowledging", async () => {
  const w = await world;
  const out = await json(await list(req(w.a)));
  assert.deepEqual(out.body.referrals.map((r: { id: string }) => r.id), [w.ra]);
  const detail = await json(await one(req(w.a), ctx(w.ra)));
  for (const text of [JSON.stringify(out.body), JSON.stringify(detail.body)])
    for (const secret of ["Secret Trucking", "Alpha", "5550191", "secret-person", "Private Street", "private story", w.la.id]) assert.equal(text.includes(secret), false, secret);
  assert.equal(detail.body.referral.summary.state, "FL");
});

test("firm A cannot read or act on firm B's lead: by referral id, lead id, made-up id, query or body", async () => {
  const w = await world;
  for (const id of [w.rb, w.lb.id, "nope"]) {
    assert.equal((await one(req(w.a), ctx(id))).status, 404, id);
    for (const action of ["acknowledge", "decline", "outcome", "note"])
      assert.equal((await act(req(w.a, "POST", { action, outcome: "signed", note: "x", practiceId: w.B.id }), ctx(id))).status, 404, `${action} ${id}`);
  }
  const filtered = await json(await list(req(w.a, "GET", undefined, `http://x/?practiceId=${w.B.id}&attorneyId=${w.B.id}&state=GA`)));
  assert.deepEqual(filtered.body.referrals.map((r: { id: string }) => r.id), [w.ra]);
  assert.equal((await store.referrals(w.lb.id))[0].outcome, "pending"); // untouched
});

test("acknowledge unlocks the contact details for that firm only, and is audited", async () => {
  const w = await world;
  assert.equal((await act(req(w.a, "POST", { action: "acknowledge" }), ctx(w.ra))).status, 200);
  const d = await json(await one(req(w.a), ctx(w.ra)));
  assert.equal(d.body.referral.contact.name, "FAKE Alpha Person");
  assert.equal(d.body.referral.contact.otherPartyCompany, "FAKE Secret Trucking");
  assert.equal(d.body.referral.contact.description, undefined); // free text was not shared
  assert.equal((await one(req(w.b), ctx(w.ra))).status, 404);
  const actions = (await store.audit(w.la.id)).filter((e) => e.actor.startsWith("practice:")).map((e) => e.action);
  assert.ok(actions.includes("practice.acknowledged") && actions.includes("practice.viewed"), actions.join());
  assert.equal(actions.filter((a) => a === "practice.viewed").length, 1); // acting is not viewing
});

test("practice tokens open no staff route, and staff tokens open no practice route", async () => {
  const w = await world;
  assert.equal((await staffLeads(req(w.a))).status, 401);
  assert.equal((await staffLead(req(w.a), ctx(w.lb.id))).status, 401);
  assert.equal((await staffPatch(req(w.a, "PATCH", { status: "closed_lost" }), ctx(w.la.id))).status, 401);
  for (const t of ["dev-token", "dev-agent-token", "", "prc_forged"]) assert.equal((await list(req(t))).status, 401, t);
});

test("login off (dev) never turns a practice session into FFC staff", async () => {
  const w = await world;
  const env = process.env as Record<string, string | undefined>;
  env.NODE_ENV = "development"; env["FFC_DEV_" + "NO_AUTH"] = "1";
  try {
    assert.equal((await staffLeads(req(w.a))).status, 401);
    assert.equal((await list(new Request("http://x/"))).status, 401); // and gives no practice access
  } finally { delete env.NODE_ENV; delete env["FFC_DEV_" + "NO_AUTH"]; }
});

test("members: only an owner manages them, only their own firm's; invites are single use; no staff emails", async () => {
  const w = await world;
  const sent = await json(await invite(req(w.a, "POST", { email: "intake-a@example.com", name: "FAKE Intake", role: "staff", practiceId: w.B.id })));
  assert.equal(sent.status, 201);
  const token = sent.body.token as string;
  assert.equal((await accept(req("", "POST", { token, password: "short" }))).status, 422);
  assert.equal((await accept(req("", "POST", { token, password: PASSWORD }))).status, 201);
  assert.equal((await accept(req("", "POST", { token, password: PASSWORD }))).status, 410);
  const staffToken = (await firmSignIn("intake-a@example.com", PASSWORD))!.token;
  assert.deepEqual((await json(await list(req(staffToken)))).body.referrals.map((r: { id: string }) => r.id), [w.ra]); // firm A, not B
  assert.equal((await members(req(staffToken))).status, 403);
  assert.equal((await invite(req(staffToken, "POST", { email: "z@example.com", name: "Z", role: "staff" }))).status, 403);
  assert.equal((await act(req(staffToken, "POST", { action: "decline" }), ctx(w.ra))).status, 403);
  assert.equal((await invite(req(w.a, "POST", { email: "someone@faultfreeclaims.com", name: "S", role: "staff" }))).status, 409);
  assert.equal((await invite(req(w.a, "POST", { email: "owner-b@example.com", name: "B", role: "staff" }))).status, 409);

  const mine = (await json(await members(req(w.a)))).body.members as { id: string; email: string; role: string }[];
  assert.deepEqual(mine.map((m) => m.email).sort(), ["intake-a@example.com", "owner-a@example.com"]);
  const theirs = (await json(await members(req(w.b)))).body.members as { id: string }[];
  assert.equal((await setMember(req(w.a, "PATCH", { active: false }), ctx(theirs[0].id))).status, 404);
  const me = mine.find((m) => m.role === "owner")!, intake = mine.find((m) => m.role === "staff")!;
  assert.equal((await setMember(req(w.a, "PATCH", { active: false }), ctx(me.id))).status, 409); // last owner
  assert.equal((await setMember(req(w.a, "PATCH", { active: false }), ctx(intake.id))).status, 200);
  assert.equal((await list(req(staffToken))).status, 401); // session gone at once
  assert.equal((await signIn("intake-a@example.com")).status, 401);
});

test("a deactivated firm cuts every member at once and voids its invites", async () => {
  const w = await world;
  const sent = await json(await invite(req(w.b, "POST", { email: "late-b@example.com", name: "FAKE Late", role: "staff" })));
  const kept = await json(await invite(req(w.b, "POST", { email: "kept-b@example.com", name: "FAKE Kept", role: "staff" })));
  const setFirm = (active: boolean) => firmPatch(req("dev-token", "PATCH", { active }), ctx(w.B.id));
  assert.equal((await setFirm(false)).status, 200);
  assert.equal((await list(req(w.b))).status, 401);
  assert.equal((await signIn("owner-b@example.com")).status, 401);
  assert.equal((await accept(req("", "POST", { token: sent.body.token, password: PASSWORD }))).status, 410);
  assert.equal((await setFirm(true)).status, 200);
  assert.equal((await list(req(w.b))).status, 401); // the old session does not come back
  assert.equal((await accept(req("", "POST", { token: kept.body.token, password: PASSWORD }))).status, 410); // nor the unused invite
});

test("15 minutes without acknowledging: the firm loses the lead, the next firm gets it, then the staff queue", async () => {
  const firms = [await makeFirm("FAKE SC One", ["SC"]), await makeFirm("FAKE SC Two", ["SC"]), await makeFirm("FAKE SC Three", ["SC"]), await makeFirm("FAKE SC Four", ["SC"])];
  const tokens = new Map<string, string>();
  for (const [i, f] of firms.entries()) {
    const t = await createFirstOwner(f.id, `sc${i}@example.com`, "FAKE", "staff-1");
    await accept(req("", "POST", { token: t, password: PASSWORD }));
    tokens.set(f.id, (await firmSignIn(`sc${i}@example.com`, PASSWORD))!.token);
  }
  const lead = await newLead("SC", "FAKE Timeout Person");
  await processLead(lead.id);
  const first = (await store.referrals(lead.id))[0];
  const later = () => Date.now() + 16 * 60_000; // other tests' unanswered referrals are swept too, so check this lead
  await sweep(Date.now() + 14 * 60_000, true);
  assert.equal((await store.referrals(lead.id)).length, 1); // still inside the window
  await sweep(later(), true);
  assert.equal((await store.referrals(lead.id)).length, 2);
  assert.equal((await one(req(tokens.get(first.attorneyId)!), ctx(first.id))).status, 404); // access gone
  assert.equal((await act(req(tokens.get(first.attorneyId)!, "POST", { action: "acknowledge" }), ctx(first.id))).status, 404);
  assert.equal(await sweep(Date.now(), true), 0); // running again right away changes nothing
  await sweep(later(), true); await sweep(later(), true); await sweep(later(), true);
  const refs = await store.referrals(lead.id);
  assert.equal(refs.length, 3); // first assignment + 2 reassignments, never the same firm twice
  assert.ok(refs.every((r) => r.outcome === "expired"));
  assert.equal(new Set(refs.map((r) => r.attorneyId)).size, 3);
  assert.equal((await store.get(lead.id))!.status, "qualified"); // back with staff
});

test("acknowledging after the window has closed is refused", async () => {
  const w = await world;
  const lead = await newLead("FL", "FAKE Slow Person");
  await processLead(lead.id);
  const ref = (await store.referrals(lead.id))[0];
  const realNow = Date.now;
  Date.now = () => realNow() + 16 * 60_000;
  try {
    assert.equal((await act(req(w.a, "POST", { action: "acknowledge" }), ctx(ref.id))).status, 409);
  } finally { Date.now = realNow; }
});

test("staff moving a lead out of Sent takes it from the firm for good, with a reason, audited", async () => {
  const w = await world;
  const lead = await newLead("FL", "FAKE Pulled Person");
  await processLead(lead.id);
  const ref = (await store.referrals(lead.id))[0];
  assert.equal((await act(req(w.a, "POST", { action: "acknowledge" }), ctx(ref.id))).status, 200);
  const patch = (body: unknown) => staffPatch(req("dev-token", "PATCH", body), ctx(lead.id));
  assert.equal((await patch({ status: "signed" })).status, 200); // within Sent/Signed the firm keeps it
  assert.equal((await one(req(w.a), ctx(ref.id))).status, 200);
  for (const body of [{ status: "contacted" }, { status: "contacted", reason: "nonsense" }, { status: "closed_lost", reason: "toString" }])
    assert.equal((await patch(body)).status, 422);
  assert.equal((await one(req(w.a), ctx(ref.id))).status, 200); // a refused move releases nothing
  assert.equal((await patch({ status: "contacted", reason: "no_contact", reasonNote: "FAKE note" })).status, 200);
  assert.equal((await one(req(w.a), ctx(ref.id))).status, 404);
  for (const action of ["acknowledge", "outcome", "note"]) assert.equal((await act(req(w.a, "POST", { action, outcome: "signed", note: "x" }), ctx(ref.id))).status, 404);
  assert.equal(JSON.stringify((await json(await list(req(w.a)))).body).includes(ref.id), false);
  const row = (await store.audit(lead.id)).find((e) => e.action === "practice.revoked")!;
  assert.deepEqual([row.actor, row.detail.from, row.detail.to, row.detail.reason], ["dev", "signed", "contacted", "no_contact"]);
  assert.equal((await patch({ status: "qualified" })).status, 200);
  assert.equal((await one(req(w.a), ctx(ref.id))).status, 404); // moving forward again gives nothing back
});

test("a lead no longer marked sent or signed is invisible to the firm, even if the referral was never withdrawn", async () => {
  const w = await world;
  const lead = await newLead("FL", "FAKE Wall Person");
  await processLead(lead.id);
  const ref = (await store.referrals(lead.id))[0];
  assert.equal((await one(req(w.a), ctx(ref.id))).status, 200);
  await store.setStatus(lead.id, "contacted", "t"); // as if the withdraw step had failed
  assert.equal((await one(req(w.a), ctx(ref.id))).status, 404);
  assert.equal((await act(req(w.a, "POST", { action: "acknowledge" }), ctx(ref.id))).status, 404);
});

test("the sweeper endpoint needs CRON_SECRET and fails closed without it", async () => {
  delete process.env.CRON_SECRET;
  assert.equal((await cronRoute.POST(req("anything", "POST"))).status, 401);
  process.env.CRON_SECRET = "cron-test-secret";
  assert.equal((await cronRoute.POST(req("wrong", "POST"))).status, 401);
  assert.equal((await cronRoute.POST(req("cron-test-secret", "POST"))).status, 200);
  assert.equal((await cronRoute.GET(req("wrong"))).status, 401);
  const ok = await cronRoute.GET(req("cron-test-secret"));
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("cache-control"), "no-store");
  process.env.FFC_LEADS_DATABASE_URL = "postgres://fake.invalid/x"; // never runs against a database
  try { assert.equal((await cronRoute.POST(req("cron-test-secret", "POST"))).status, 404); } finally { delete process.env.FFC_LEADS_DATABASE_URL; }
  delete process.env.CRON_SECRET;
});

test("every API handler checks who is calling", () => {
  const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
  const root = join(__dirname, "..", "src", "app", "api", "v1");
  // Public by nature: they ARE the sign-in or invite step.
  // billing/webhook and webhooks/callrail are called by those services: their signature is the check. health says only up or down.
  const open = new Set(["auth/login/route.ts", "practice/login/route.ts", "practice/two-factor/verify/route.ts", "practice/two-factor/enrol/route.ts", "practice/invites/accept/route.ts", "billing/webhook/route.ts", "webhooks/callrail/route.ts", "health/route.ts"]);
  for (const f of walk(root).filter((p) => p.endsWith("route.ts"))) {
    const name = f.slice(root.length + 1);
    if (open.has(name)) continue;
    const src = readFileSync(f, "utf8");
    assert.equal(/export (const|\{) *(GET|POST|PATCH|PUT|DELETE)/.test(src), false, `${name}: use "export async function"`);
    const handlers = src.split(/export async function /).slice(1);
    assert.ok(handlers.length, name);
    for (const h of handlers) assert.match(h, name.startsWith("practice/") ? /requirePractice\(/ : name.startsWith("cron/") ? /isCron\(/ : name === "leads/chat/route.ts" || name === "intake/fallback-ping/route.ts" ? /isIntake\(/ : name === "smoke/route.ts" ? /isSmoke\(/ : /requireStaff\(/, `${name}: ${h.slice(0, 20)}`);
  }
});
