// What pausing a firm needs from Postgres (the switch itself is firmRepo.setPause / resume, under the firm's row lock).
import { and, eq, gt, isNotNull, isNull } from "drizzle-orm";
import { firmSettings, referrals } from "../../db/schema";
import { resumeDue, type Pause } from "../receiving";
import type { Db } from "./firm";

/** The firm's referrals nobody there has answered, paged by id: never through a capped list. */
export const unansweredOf = (db: Db, attorneyId: string, after = "") =>
  db.select({ id: referrals.id, leadId: referrals.leadId }).from(referrals)
    .where(and(eq(referrals.attorneyId, attorneyId), eq(referrals.outcome, "pending"), isNull(referrals.acknowledgedAt), isNull(referrals.revokedAt), after ? gt(referrals.id, after) : undefined))
    .orderBy(referrals.id).limit(200);

/** Pauses in force, by firm, for the staff list. */
export async function pausesInForce(db: Db, now = Date.now()): Promise<Record<string, Pause>> {
  const rows = await db.select({ id: firmSettings.attorneyId, pause: firmSettings.pause }).from(firmSettings).where(isNotNull(firmSettings.pause));
  return Object.fromEntries(rows.flatMap((r) => (r.pause && !resumeDue(r.pause, now) ? [[r.id, r.pause]] : [])));
}
