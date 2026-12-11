import { randomBytes } from "node:crypto";
import { and, desc, eq, sql, inArray } from "drizzle-orm";
import { db } from "@/db";
import { account, auditEvents, session, twoFactor, user } from "@/db/schema";
import { getAuth, makeAuth, revokeResetLinks, revokeTrustedDevices } from "./auth";
import { accountMailOn, mailPasswordReset, mailStaffInvite, mailTwoFactorReset, RESET_LINK_HOURS, type MailResult } from "./account-mail";

export type Role = "admin" | "agent";
export interface StaffRow { id: string; name: string; email: string; role: Role; active: boolean; createdAt: string; lastSignIn: string | null }

const audit = (actor: string, action: "staff.created" | "staff.role_changed" | "staff.deactivated" | "staff.reactivated" | "staff.password_changed" | "staff.password_reset" | "staff.two_factor_reset", detail: Record<string, string>) =>
  db().insert(auditEvents).values({ leadId: null, actor, action, detail }); // ids and roles only, never emails or passwords

/** The staff screens and APIs act on FFC staff only: a firm's account can never be listed, promoted or reset here. */
const isStaff = inArray(user.role, ["admin", "agent"]);
const staffUser = (id: string) => and(eq(user.id, id), isStaff);
const activeAdmins = sql`(select count(*) from ${user} where ${user.role} = 'admin' and ${user.active})`;

export async function listStaff(): Promise<StaffRow[]> {
  const rows = await db().select({
    id: user.id, name: user.name, email: user.email, role: user.role, active: user.active, createdAt: user.createdAt,
    lastSignIn: sql<Date | null>`(select max(${session.createdAt}) from ${session} where ${session.userId} = ${user.id})`,
  }).from(user).where(isStaff).orderBy(desc(user.createdAt));
  return rows.map((r) => ({ id: r.id, name: r.name, email: r.email, role: r.role as Role, active: r.active, createdAt: r.createdAt.toISOString(), lastSignIn: r.lastSignIn ? new Date(r.lastSignIn).toISOString() : null }));
}

export type ChangeRoleResult = "ok" | "not_found" | "last_admin";

/**
 * Change a staff user's role. At least one ACTIVE admin must always remain: demoting the last one is refused
 * (checked inside the same UPDATE, so two concurrent demotions cannot both win). Every change is audited.
 */
export async function changeRoleById(id: string, role: Role, actor: string): Promise<ChangeRoleResult> {
  if (role !== "admin" && role !== "agent") return "not_found"; // whatever the caller was told
  const [u] = await db().select({ id: user.id, role: user.role }).from(user).where(staffUser(id));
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
  const [u] = await db().select({ id: user.id, role: user.role, active: user.active }).from(user).where(staffUser(id));
  if (!u) return "not_found";
  if (u.active === active) return "ok";
  if (!active && id === actorUserId) return "self";
  const guard = !active && u.role === "admin" ? sql`${activeAdmins} > 1` : sql`true`;
  const done = await db().update(user).set({ active, updatedAt: new Date() }).where(and(eq(user.id, id), guard)).returning({ id: user.id });
  if (!done.length) return "last_admin";
  if (!active) { await db().delete(session).where(eq(session.userId, id)); await revokeTrustedDevices(id); await revokeResetLinks(id); } // revoke now
  await audit(actor, active ? "staff.reactivated" : "staff.deactivated", { userId: id });
  return "ok";
}

/** Gives a just-created account (no access yet) a staff role. */
export async function makeStaff(userId: string, role: Role, extra: { mustChangePassword?: boolean } = {}) {
  await db().update(user).set({ role: role === "admin" ? "admin" : "agent", ...extra }).where(and(eq(user.id, userId), eq(user.role, "none")));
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
    // One-time password: the user must replace it at first sign-in.
    await makeStaff(res.user.id, input.role, { mustChangePassword: true });
    await audit(actor, "staff.created", { userId: res.user.id, role: input.role });
    return { ok: true, id: res.user.id, tempPassword };
  } catch {
    return { ok: false, error: "failed" };
  }
}

export async function displayName(userId: string): Promise<string> {
  const [u] = await db().select({ n: user.name }).from(user).where(eq(user.id, userId));
  return u?.n ?? "";
}
export async function mustChangePassword(userId: string): Promise<boolean> {
  const [u] = await db().select({ m: user.mustChangePassword }).from(user).where(eq(user.id, userId));
  return Boolean(u?.m);
}

/** Change the signed-in user's own password. Verifies the current one, signs out every other session, clears the forced-change flag. */
export async function changeOwnPassword(headers: Headers, userId: string, currentPassword: string, newPassword: string): Promise<{ token: string | null } | null> {
  let token: string | null = null;
  try {
    // Better Auth deletes ALL sessions and opens a fresh one for this device; the bearer plugin puts its token in `set-auth-token`.
    const res = await getAuth().api.changePassword({ headers, returnHeaders: true, body: { currentPassword, newPassword, revokeOtherSessions: true } });
    token = res.headers.get("set-auth-token");
  } catch {
    return null; // wrong current password (or rejected by Better Auth); no detail leaked
  }
  await db().update(user).set({ mustChangePassword: false, updatedAt: new Date() }).where(eq(user.id, userId));
  await revokeTrustedDevices(userId);
  await revokeResetLinks(userId);
  await audit(userId, "staff.password_changed", { userId });
  return { token };
}

/** Admin reset: new random one-time password, all sessions revoked, change forced at next sign-in. Returns the password once (or null if no such user). */
export async function resetPassword(userId: string, actor: string): Promise<string | null> {
  const [u] = await db().select({ id: user.id }).from(user).where(staffUser(userId));
  if (!u) return null;
  const tempPassword = randomBytes(15).toString("base64url");
  const hash = await (await getAuth().$context).password.hash(tempPassword);
  await db().update(account).set({ password: hash, updatedAt: new Date() }).where(and(eq(account.userId, userId), eq(account.providerId, "credential")));
  await db().update(user).set({ mustChangePassword: true, updatedAt: new Date() }).where(eq(user.id, userId));
  await db().delete(session).where(eq(session.userId, userId));
  await revokeTrustedDevices(userId);
  await revokeResetLinks(userId);
  await audit(actor, "staff.password_reset", { userId });
  return tempPassword;
}

/**
 * Admin reset for someone who lost their authenticator and backup codes: the second factor is removed and every session
 * ends, so they enrol again at their next sign-in. Not for yourself: a stolen session must not be able to drop it.
 */
export async function resetTwoFactor(userId: string, actor: string, actorUserId: string): Promise<"ok" | "not_found" | "self"> {
  if (userId === actorUserId) return "self";
  const [u] = await db().select({ id: user.id }).from(user).where(staffUser(userId));
  if (!u) return "not_found";
  await db().update(user).set({ twoFactorEnabled: false, updatedAt: new Date() }).where(eq(user.id, userId));
  await db().delete(twoFactor).where(eq(twoFactor.userId, userId));
  await db().delete(session).where(eq(session.userId, userId));
  await revokeTrustedDevices(userId);
  await audit(actor, "staff.two_factor_reset", { userId });
  return "ok";
}

const emailOf = async (userId: string) => (await db().select({ email: user.email }).from(user).where(staffUser(userId)))[0]?.email ?? "";
export const tellTwoFactorReset = async (userId: string): Promise<MailResult> => mailTwoFactorReset(await emailOf(userId));

/**
 * Email a one-time link to choose a password (the record Better Auth's own /reset-password consumes). Only "sent" means
 * the person has it; otherwise the link is withdrawn and the caller shows the temporary password instead.
 */
export async function emailPasswordLink(userId: string, kind: "invite" | "reset"): Promise<MailResult> {
  const email = await emailOf(userId);
  if (!accountMailOn() || !email) return "off";
  try {
    const token = randomBytes(32).toString("base64url");
    await revokeResetLinks(userId);
    await (await getAuth().$context).internalAdapter.createVerificationValue({ identifier: `reset-password:${token}`, value: userId, expiresAt: new Date(Date.now() + RESET_LINK_HOURS * 3600_000) });
    const sent = await (kind === "invite" ? mailStaffInvite : mailPasswordReset)(email, token);
    if (sent !== "sent") await revokeResetLinks(userId);
    return sent;
  } catch (e) {
    console.error("!!! account mail: could not make a password link", e instanceof Error ? e.name : "");
    return "failed";
  }
}
