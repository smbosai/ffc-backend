import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { auditEvents, user } from "@/db/schema";

export type ChangeRoleResult = "ok" | "not_found" | "last_admin";

/**
 * Change a staff user's role. The app must always keep at least one admin: demoting the last
 * admin is refused (checked inside the same UPDATE, so two concurrent demotions cannot both win).
 * Every change is audited: who did it, to whom, old role, new role (ids and roles only).
 */
export async function changeRole(email: string, role: "admin" | "agent", actor: string): Promise<ChangeRoleResult> {
  const [u] = await db().select({ id: user.id, role: user.role }).from(user).where(eq(user.email, email.toLowerCase()));
  if (!u) return "not_found";
  if (u.role === role) return "ok";
  const guard = role === "agent"
    ? sql`(select count(*) from ${user} where ${user.role} = 'admin') > 1` // demotion: another admin must remain
    : sql`true`;
  const done = await db().update(user).set({ role, updatedAt: new Date() }).where(and(eq(user.id, u.id), eq(user.role, u.role), guard)).returning({ id: user.id });
  if (!done.length) return role === "agent" ? "last_admin" : "not_found";
  await db().insert(auditEvents).values({ leadId: null, actor, action: "staff.role_changed", detail: { userId: u.id, from: u.role, to: role } });
  return "ok";
}
