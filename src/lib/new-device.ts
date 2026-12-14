// "New device" = a browser and system we have not recorded for this account. The first one ever recorded is the sign-in
// they were invited to, so it is only noted. Never stops a sign-in.
import { and, eq } from "drizzle-orm";
import { afterSafely } from "@/lib/safe-after";
import { db } from "@/db";
import { auditEvents, user } from "@/db/schema";
import { mailNewDevice } from "./account-mail";
import { deviceLabel } from "./practice/trusted-devices";

export async function noteSignIn(userId: string, userAgent: string, path: string) {
  try {
    const [u] = await db().select({ email: user.email, twoStep: user.twoFactorEnabled }).from(user).where(eq(user.id, userId));
    // With two-step on, the password step opens a session that is thrown away: only a verified code is a sign-in.
    if (!u || !(path.startsWith("/two-factor/verify") || (path === "/sign-in/email" && !u.twoStep))) return;
    const device = deviceLabel(userAgent);
    const seen = await db().select({ detail: auditEvents.detail }).from(auditEvents).where(and(eq(auditEvents.action, "account.signin_device"), eq(auditEvents.actor, userId)));
    if (seen.some((r) => (r.detail as Record<string, string>).device === device)) return;
    await db().insert(auditEvents).values({ leadId: null, actor: userId, action: "account.signin_device", detail: { userId, device } });
    if (!seen.length) return;
    const tell = () => mailNewDevice(u.email, device);
    // Sent after the reply: signing in does not wait on the email service. Outside a request (tests, scripts), now.
    try { afterSafely("new_device_notice_failed", tell); } catch { await tell(); }
  } catch (e) {
    console.error("!!! new-device notice failed", e instanceof Error ? e.name : "");
  }
}
