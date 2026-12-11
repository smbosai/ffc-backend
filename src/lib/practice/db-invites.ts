// A firm person's account with a database: FFC sends a one-time invite, the person sets their own password. Invites sit
// in Better Auth's verification table (only the token's hash). An email address counts as VERIFIED only when the invite
// was emailed to it, because then only the holder of that inbox ever had the link. A link an admin passes on by hand
// proves nothing, so that account stays unverified (and gets no firm alerts).
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import { attorneys, auditEvents, twoFactor, session, user, verification } from "@/db/schema";
import { revokeTrustedDevices } from "../auth";
import { createFirmUser } from "../firm-users";
import { sendMail } from "../mail";
import { authBaseUrl } from "../mode";
import type { MemberRole } from "./store";

const identifier = (token: string) => `firm-invite:${createHash("sha256").update(token).digest("hex")}`;
type Invite = { firmId: string; email: string; name: string; role: MemberRole; emailed: boolean };
const HOURS = 48;

export async function inviteFirmUser(firmId: string, i: { email: string; name: string; role: MemberRole }, staffId: string): Promise<{ emailed: true } | { emailed: false; token: string } | "not_found" | "email_taken"> {
  const [firm] = await db().select({ active: attorneys.active }).from(attorneys).where(eq(attorneys.id, firmId));
  if (!firm?.active) return "not_found";
  const email = i.email.trim().toLowerCase();
  const [taken] = await db().select({ role: user.role }).from(user).where(eq(user.email, email));
  if (taken && taken.role !== "none") return "email_taken";
  const token = randomBytes(32).toString("base64url"), id = randomUUID();
  const invite: Invite = { firmId, email, name: i.name, role: i.role, emailed: false };
  await db().insert(verification).values({ id, identifier: identifier(token), value: JSON.stringify(invite), expiresAt: new Date(Date.now() + HOURS * 3600_000) });
  await db().insert(auditEvents).values({ leadId: null, actor: staffId, action: "practice.invited", detail: { attorneyId: firmId, role: i.role } });
  const base = authBaseUrl();
  const sent = base ? await sendMail({
    from: process.env.FFC_FIRM_ALERT_FROM, to: email, subject: "FaultFreeClaims: set up your firm's sign-in",
    text: `You were invited to your firm's FaultFreeClaims portal.\n\nSet your password within ${HOURS} hours:\n${base}/practice/invite#${token}\n\nIf you did not expect this, ignore this email.`,
  }) : "off";
  if (sent !== "sent") return { emailed: false, token };
  await db().update(verification).set({ value: JSON.stringify({ ...invite, emailed: true }) }).where(eq(verification.id, id));
  return { emailed: true }; // the link is not shown to anyone else
}

/** Single use: the row is taken out before anything else happens. If making the account then fails, send a new invite. */
export async function acceptFirmInvite(token: string, password: string): Promise<"ok" | "gone"> {
  const [row] = await db().delete(verification).where(and(eq(verification.identifier, identifier(token)), gt(verification.expiresAt, new Date()))).returning();
  if (!row) return "gone";
  const i = JSON.parse(row.value) as Invite;
  const [firm] = await db().select({ active: attorneys.active }).from(attorneys).where(eq(attorneys.id, i.firmId));
  if (!firm?.active) return "gone";
  const made = await createFirmUser({ firmId: i.firmId, email: i.email, name: i.name, role: i.role, password });
  if (made === "exists") return "gone";
  if (i.emailed) await db().update(user).set({ emailVerified: true }).where(eq(user.id, made.id));
  return "ok";
}

export const firmPeople = async (firmId: string) =>
  (await db().select().from(user).where(and(eq(user.firmId, firmId), eq(user.role, "firm"))).orderBy(user.createdAt))
    .map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.firmRole ?? "staff", active: u.active !== false, twoFactor: Boolean(u.twoFactorEnabled), emailVerified: u.emailVerified }));

/** Lost phone and backup codes: they set two-step sign-in up again at the next sign-in. */
export async function resetFirmTwoFactor(firmId: string, userId: string, staffId: string): Promise<boolean> {
  const [u] = await db().update(user).set({ twoFactorEnabled: false, updatedAt: new Date() }).where(and(eq(user.id, userId), eq(user.firmId, firmId), eq(user.role, "firm"))).returning({ id: user.id });
  if (!u) return false;
  await db().delete(twoFactor).where(eq(twoFactor.userId, userId));
  await db().delete(session).where(eq(session.userId, userId));
  await revokeTrustedDevices(userId);
  await db().insert(auditEvents).values({ leadId: null, actor: staffId, action: "practice.two_factor_reset", detail: { attorneyId: firmId, memberId: userId } });
  return true;
}
