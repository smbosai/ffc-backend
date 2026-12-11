// Firm people as Better Auth users (database mode): role "firm" plus their firm id. One auth system for sessions,
// password rules, rate limits and two-step sign-in. The firm id ALWAYS comes from the user row, never from a request.
// Sample data keeps its in-memory stand-in (./practice/store); the portal stays off with a database until the DB step
// is finished, so nothing calls requireFirmUser yet.
import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { attorneys, auditEvents, session, user } from "@/db/schema";
import { getAuth, makeAuth, revokeTrustedDevices } from "./auth";
import { realAuthConfigured, usingDatabase } from "./mode";
import type { MemberRole, PracticeActor } from "./practice/store";

export async function requireFirmUser(req: Request): Promise<PracticeActor | null> {
  if (!usingDatabase() || !realAuthConfigured()) return null;
  try {
    const s = await getAuth().api.getSession({ headers: req.headers });
    const u = s?.user as { id: string; role?: string; active?: boolean; mustChangePassword?: boolean; twoFactorEnabled?: boolean | null; firmId?: string | null; firmRole?: string | null } | undefined;
    // Two-step sign-in is required before anything, as for staff.
    if (!u || u.role !== "firm" || u.active === false || u.mustChangePassword || !u.twoFactorEnabled || !u.firmId || (u.firmRole !== "owner" && u.firmRole !== "staff")) return null;
    const [firm] = await db().select({ active: attorneys.active }).from(attorneys).where(eq(attorneys.id, u.firmId));
    return firm?.active ? { kind: "practice", memberId: u.id, practiceId: u.firmId, memberRole: u.firmRole } : null;
  } catch {
    return null;
  }
}

/** For invite acceptance only: the firm and role come from the invite we issued, never from the person's request. */
export async function createFirmUser(i: { firmId: string; email: string; name: string; role: MemberRole; password: string }): Promise<{ id: string } | "exists"> {
  const email = i.email.trim().toLowerCase();
  const [taken] = await db().select({ id: user.id }).from(user).where(eq(user.email, email));
  if (taken) return "exists";
  const res = await makeAuth({ allowSignUp: true }).api.signUpEmail({ body: { email, name: i.name, password: i.password } });
  // Until this runs the account has role "none": no access to anything.
  await db().update(user).set({ role: "firm", firmId: i.firmId, firmRole: i.role }).where(eq(user.id, res.user.id));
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
