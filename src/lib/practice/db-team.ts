// A firm's own people, with a database. Every function takes the firm id from the signed-in owner (or, for FFC admins,
// from the address) and matches user.firmId AND role "firm": a staff account or another firm's person is "not found".
import { randomBytes } from "node:crypto";
import { and, desc, eq, gt, like, ne, sql } from "drizzle-orm";
import { db, withTxDb } from "@/db";
import { account, attorneys, auditEvents, session, user, verification } from "@/db/schema";
import { accountMailOn, mailFirmPasswordReset, RESET_LINK_HOURS, type MailResult } from "../account-mail";
import { getAuth, revokeResetLinks, revokeTrustedDevices } from "../auth";
import type { AuditAction } from "../types";
import { deviceLabel } from "./trusted-devices";
import type { PracticeActor } from "./store";

const person = (firmId: string, userId: string) => and(eq(user.id, userId), eq(user.firmId, firmId), eq(user.role, "firm"));
const record = (actor: string, action: AuditAction, detail: Record<string, string>) => db().insert(auditEvents).values({ leadId: null, actor, action, detail });

/** A firm always keeps one active owner. The firm row is locked, so two owners cannot switch each other off at once. */
export async function setFirmMemberActive(actor: PracticeActor, memberId: string, active: boolean): Promise<"ok" | "not_found" | "last_owner"> {
  const firm = actor.practiceId;
  const out = await withTxDb((d) => d.transaction(async (tx) => {
    await tx.select({ id: attorneys.id }).from(attorneys).where(eq(attorneys.id, firm)).for("update");
    const [m] = await tx.select({ role: user.firmRole }).from(user).where(person(firm, memberId));
    if (!m) return "not_found" as const;
    if (!active && m.role === "owner") {
      const [other] = await tx.select({ id: user.id }).from(user)
        .where(and(eq(user.firmId, firm), eq(user.role, "firm"), eq(user.firmRole, "owner"), ne(user.id, memberId), sql`${user.active} is distinct from false`)).limit(1);
      if (!other) return "last_owner" as const;
    }
    await tx.update(user).set({ active, updatedAt: new Date() }).where(person(firm, memberId));
    if (!active) {
      await tx.delete(session).where(eq(session.userId, memberId));
      // Invites they sent die with them, and stay dead if they come back.
      await tx.delete(verification).where(and(like(verification.identifier, "firm-invite:%"), sql`(${verification.value})::jsonb ->> 'invitedBy' = ${`practice:${memberId}`}`));
    }
    await tx.insert(auditEvents).values({ leadId: null, actor: `practice:${actor.memberId}`, action: active ? "practice.member_reactivated" : "practice.member_deactivated", detail: { attorneyId: firm, memberId } });
    return "ok" as const;
  }));
  if (out === "ok" && !active) {
    await revokeTrustedDevices(memberId);
    await revokeResetLinks(memberId);
  }
  return out;
}

export type ResetResult = MailResult | "not_found" | "owner" | "unverified";

/**
 * Email a one-time link to choose a new password. Nothing changes unless the email went out, so a mail fault never locks
 * anyone out, and the link is never shown to the person who asked for it. When it did go out, the old password stops
 * working and every session ends; two-step sign-in stays.
 */
export async function resetFirmPassword(firmId: string, memberId: string, by: { actor: string; ffc: boolean }): Promise<ResetResult> {
  const [m] = await db().select({ email: user.email, role: user.firmRole, active: user.active, verified: user.emailVerified }).from(user).where(person(firmId, memberId));
  if (!m || m.active === false) return "not_found";
  // An owner resets their team, not another owner or themselves: FFC does owners.
  if (!by.ffc && m.role === "owner") return "owner";
  if (!by.ffc && !m.verified) return "unverified";
  if (!accountMailOn()) return "off";
  const token = randomBytes(32).toString("base64url");
  const ctx = await getAuth().$context;
  await revokeResetLinks(memberId);
  await ctx.internalAdapter.createVerificationValue({ identifier: `reset-password:${token}`, value: memberId, expiresAt: new Date(Date.now() + RESET_LINK_HOURS * 3600_000) });
  const sent = await mailFirmPasswordReset(m.email, token);
  if (sent !== "sent") { await revokeResetLinks(memberId); return sent; }
  const unusable = await ctx.password.hash(randomBytes(32).toString("base64url"));
  await db().update(account).set({ password: unusable, updatedAt: new Date() }).where(and(eq(account.userId, memberId), eq(account.providerId, "credential")));
  await db().delete(session).where(eq(session.userId, memberId));
  await revokeTrustedDevices(memberId);
  await record(by.actor, "practice.password_reset", { attorneyId: firmId, memberId });
  return "sent";
}

const sessionId = async (req: Request) => (await getAuth().api.getSession({ headers: req.headers }))?.session.id ?? "";

/** The places this person is signed in now. */
export async function myFirmDevices(req: Request, actor: PracticeActor) {
  const current = await sessionId(req);
  const rows = await db().select().from(session).where(and(eq(session.userId, actor.memberId), gt(session.expiresAt, new Date()))).orderBy(desc(session.updatedAt)).limit(50);
  return rows.map((s) => ({ id: s.id, label: deviceLabel(s.userAgent ?? ""), createdAt: s.createdAt.toISOString(), lastUsedAt: s.updatedAt.toISOString(), current: s.id === current }));
}

/** Ends every other session and untrusts every device (this one is asked for a code at its next sign-in). */
export async function signOutOtherFirmDevices(req: Request, actor: PracticeActor): Promise<boolean> {
  const current = await sessionId(req);
  if (!current) return false;
  await db().delete(session).where(and(eq(session.userId, actor.memberId), ne(session.id, current)));
  await revokeTrustedDevices(actor.memberId);
  await record(`practice:${actor.memberId}`, "practice.devices_signed_out", { attorneyId: actor.practiceId, memberId: actor.memberId });
  return true;
}
