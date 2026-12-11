// Who at a firm can be alerted: its own active accounts with a VERIFIED email address. The firm id comes from the referral, never from a request.
import { and, eq } from "drizzle-orm";
import { user } from "../../db/schema";
import type { Db } from "./firm";
import type { Recipient } from "./sweep";

export async function firmRecipients(db: Db, attorneyId: string): Promise<Recipient[]> {
  const rows = await db.select({ id: user.id, email: user.email, firmRole: user.firmRole, active: user.active }).from(user)
    .where(and(eq(user.firmId, attorneyId), eq(user.role, "firm"), eq(user.active, true), eq(user.emailVerified, true)));
  return rows.map((r) => ({ id: r.id, email: r.email, role: r.firmRole === "owner" ? "owner" : "staff", active: r.active }));
}
