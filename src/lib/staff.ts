import { randomBytes } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { auditEvents, session, user } from "@/db/schema";
import { makeAuth } from "./auth";

export type Role = "admin" | "agent";
export interface StaffRow { id: string; name: string; email: string; role: Role; active: boolean; createdAt: string; lastSignIn: string | null }

const audit = (actor: string, action: "staff.created" | "staff.role_changed" | "staff.deactivated" | "staff.reactivated", detail: Record<string, string>) =>
  db().insert(auditEvents).values({ leadId: null, actor, action, detail }); // ids and roles only, never emails or passwords

const activeAdmins = sql`(select count(*) from ${user} where ${user.role} = 'admin' and ${user.active})`;

export async function listStaff(): Promise<StaffRow[]> {
  const rows = await db().select({
    id: user.id, name: user.name, email: user.email, role: user.role, active: user.active, createdAt: user.createdAt,
    lastSignIn: sql<Date | null>`(select max(${session.createdAt}) from ${session} where ${session.userId} = ${user.id})`,
  }).from(user).orderBy(desc(user.createdAt));
  return rows.map((r) => ({ id: r.id, name: r.name, email: r.email, role: r.role as Role, active: r.active, createdAt: r.createdAt.toISOString(), lastSignIn: r.lastSignIn ? new Date(r.lastSignIn).toISOString() : null }));
}

export type ChangeRoleResult = "ok" | "not_found" | "last_admin";

/**
 * Change a staff user's role. At least one ACTIVE admin must always remain: demoting the last one is refused
 * (checked inside the same UPDATE, so two concurrent demotions cannot both win). Every change is audited.
 */
export async function changeRoleById(id: string, role: Role, actor: string): Promise<ChangeRoleResult> {
  const [u] = await db().select({ id: user.id, role: user.role }).from(user).where(eq(user.id, id));
  if (!u) return "not_found";
  if (u.role === role) return "ok";
  const guard = role === "agent" ? sql`${activeAdmins} > 1` : sql`true`;
  const done = await db().update(user).set({ role, updatedAt: new Date() }).where(and(eq(user.id, u.id), eq(user.role, u.role), guard)).returning({ id: user.id });
  if (!done.length) return role === "agent" ? "last_admin" : "not_found";
  await audit(actor, "staff.role_changed", { userId: u.id, from: u.role, to: role });
  return "ok";
}

export async function changeRole(email: string, role: Role, actor: string): Promise<ChangeRoleResult> {
  const [u] = await db().select({ id: user.id }).from(user).where(eq(user.email, email.toLowerCase()));
  return u ? changeRoleById(u.id, role, actor) : "not_found";
}

export type ActiveResult = "ok" | "not_found" | "last_admin" | "self";

/** Deactivate (sessions revoked, row kept for audit) or reactivate. Cannot deactivate yourself or the last active admin. */
export async function setActive(id: string, active: boolean, actor: string, actorUserId: string): Promise<ActiveResult> {
  const [u] = await db().select({ id: user.id, role: user.role, active: user.active }).from(user).where(eq(user.id, id));
  if (!u) return "not_found";
  if (u.active === active) return "ok";
  if (!active && id === actorUserId) return "self";
  const guard = !active && u.role === "admin" ? sql`${activeAdmins} > 1` : sql`true`;
  const done = await db().update(user).set({ active, updatedAt: new Date() }).where(and(eq(user.id, id), guard)).returning({ id: user.id });
  if (!done.length) return "last_admin";
  if (!active) await db().delete(session).where(eq(session.userId, id)); // revoke every session now
  await audit(actor, active ? "staff.reactivated" : "staff.deactivated", { userId: id });
  return "ok";
}

export type CreateResult = { ok: true; id: string; tempPassword: string } | { ok: false; error: "exists" | "failed" };

/**
 * Create a staff user with a random one-time password. The caller shows it ONCE to the admin;
 * it is never stored or logged by the app (only its hash lives in Better Auth's account table).
 */
export async function createStaff(input: { email: string; name: string; role: Role }, actor: string): Promise<CreateResult> {
  const email = input.email.toLowerCase();
  const [dup] = await db().select({ id: user.id }).from(user).where(eq(user.email, email));
  if (dup) return { ok: false, error: "exists" };
  const tempPassword = randomBytes(15).toString("base64url"); // 20 chars
  try {
    const res = await makeAuth({ allowSignUp: true }).api.signUpEmail({ body: { email, name: input.name, password: tempPassword } });
    if (input.role === "admin") await db().update(user).set({ role: "admin" }).where(eq(user.id, res.user.id));
    await audit(actor, "staff.created", { userId: res.user.id, role: input.role });
    return { ok: true, id: res.user.id, tempPassword };
  } catch {
    return { ok: false, error: "failed" };
  }
}
