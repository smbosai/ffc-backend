// Firm people as Better Auth users (database mode): role "firm" plus their firm id. One auth system for sessions,
// password rules, rate limits and two-step sign-in. The firm id ALWAYS comes from the user row, never from a request.
// Sample data keeps its in-memory stand-in (./practice/store); the portal stays off with a database until the DB step
// is finished, so nothing calls requireFirmUser yet.
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { attorneys, auditEvents, session, user } from "@/db/schema";
import { getAuth, makeAuth, revokeTrustedDevices } from "./auth";
import { realAuthConfigured, usingDatabase } from "./mode";
import type { MemberRole, PracticeActor } from "./practice/store";
import { refuseUntilSetUp, staffSetupNeeded } from "./session";

/**
 * A password alone never gets in: without two-step sign-in (or with a one-time password) the answer is null, and
 * unauthorized(req) tells the page to send them to set-up. `allowSetup` is ONLY for the set-up routes themselves.
 */
export async function requireFirmUser(req: Request, opts: { allowSetup?: boolean } = {}): Promise<PracticeActor | null> {
  if (!usingDatabase() || !realAuthConfigured()) return null;
  try {
    const s = await getAuth().api.getSession({ headers: req.headers });
    const u = s?.user as { id: string; role?: string; active?: boolean; mustChangePassword?: boolean; twoFactorEnabled?: boolean | null; firmId?: string | null; firmRole?: string | null } | undefined;
    if (!u || u.role !== "firm" || u.active === false || !u.firmId || (u.firmRole !== "owner" && u.firmRole !== "staff")) return null;
    const [firm] = await db().select({ active: attorneys.active }).from(attorneys).where(eq(attorneys.id, u.firmId));
    if (!firm?.active) return null;
    const setup = opts.allowSetup ? null : staffSetupNeeded(u); // the same two requirements as for staff
    if (setup) { refuseUntilSetUp(req, setup); return null; }
    return { kind: "practice", memberId: u.id, practiceId: u.firmId, memberRole: u.firmRole };
  } catch {
    return null;
  }
}

/** For invite acceptance only: the firm and role come from the invite we issued, never from the person's request. */
export async function createFirmUser(i: { firmId: string; email: string; name: string; role: MemberRole; password: string }): Promise<{ id: string } | "exists"> {
  const email = i.email.trim().toLowerCase();
  const [taken] = await db().select({ id: user.id, role: user.role }).from(user).where(eq(user.email, email));
  // A "none" account is a half-made one (our code failed between the two steps): no access and nothing in it.
  if (taken && taken.role !== "none") return "exists";
  if (taken) await db().delete(user).where(and(eq(user.id, taken.id), eq(user.role, "none")));
  const res = await makeAuth({ allowSignUp: true }).api.signUpEmail({ body: { email, name: i.name, password: i.password } });
  try {
    // Until this runs the account has role "none": no access to anything.
    await db().update(user).set({ role: "firm", firmId: i.firmId, firmRole: i.role }).where(eq(user.id, res.user.id));
  } catch (e) {
    await db().delete(user).where(and(eq(user.id, res.user.id), eq(user.role, "none"))); // so a retry can use the email
    throw e;
  }
  await db().insert(auditEvents).values({ leadId: null, actor: "system", action: "practice.joined", detail: { attorneyId: i.firmId, memberId: res.user.id } });
  return { id: res.user.id };
}

/** The firm was switched off: everyone there is signed out and their devices are no longer trusted. */
export async function endFirmSessions(attorneyId: string) {
  const people = (await db().select({ id: user.id }).from(user).where(eq(user.firmId, attorneyId))).map((u) => u.id);
  if (!people.length) return;
  await db().delete(session).where(inArray(session.userId, people));
  for (const id of people) await revokeTrustedDevices(id);
}
