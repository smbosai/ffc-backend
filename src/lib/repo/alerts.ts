// The alert ladder's rows in Postgres: start it, erase it, each member's preferences, one-tap links, the timings.
import { and, eq, inArray, lt } from "drizzle-orm";
import { alertOutbox, memberAlertPrefs, opsState, referralAlerts, referrals, usedAlertLinks } from "../../db/schema";
import { readLink } from "../alerts/links";
import { DEFAULT_PREFS, type Prefs } from "../alerts/prefs";
import { DEFAULT_LADDER, type LadderSettings } from "../practice/referral-state";
import type { Db } from "./firm";

export const LADDER_KEY = "ladder";
export async function ladderFrom(tx: Db): Promise<LadderSettings> {
  const [row] = await tx.select({ value: opsState.value }).from(opsState).where(eq(opsState.key, LADDER_KEY));
  return { ...DEFAULT_LADDER, ...(row?.value as Partial<LadderSettings> | undefined) };
}

/** Inside the send transaction: a referral is never saved without its alert. Only a router assignment can move on. */
export async function startAlerts(tx: Db, r: { id: string; leadId: string; sentBy: string; sentAt: Date }) {
  const set = await ladderFrom(tx), after = (min: number) => new Date(r.sentAt.getTime() + min * 60_000);
  await tx.update(referrals).set({ autoReassign: r.sentBy === "system:router", windowMs: set.reassignMin * 60_000 }).where(eq(referrals.id, r.id));
  await tx.insert(referralAlerts).values({ referralId: r.id, leadId: r.leadId, remindAt: after(set.remindMin), staffAt: after(set.staffMin) });
  await tx.insert(alertOutbox).values({ referralId: r.id, kind: "new" });
}

/** Part of a deletion request, in its transaction. */
export async function eraseAlertRows(tx: Db, leadId: string) {
  const ids = (await tx.select({ id: referrals.id }).from(referrals).where(eq(referrals.leadId, leadId))).map((x) => x.id);
  if (ids.length) await tx.delete(alertOutbox).where(inArray(alertOutbox.referralId, ids));
  await tx.delete(referralAlerts).where(eq(referralAlerts.leadId, leadId));
}

/** One firm's alert preferences. TENANT ISOLATION: the firm id comes from the signed-in user. */
export function alertPrefs(db: Db, attorneyId: string) {
  return {
    async of(memberId: string): Promise<Prefs> {
      const [row] = await db.select().from(memberAlertPrefs).where(and(eq(memberAlertPrefs.memberId, memberId), eq(memberAlertPrefs.attorneyId, attorneyId)));
      return row?.prefs ?? DEFAULT_PREFS;
    },
    /** `prefs` already through parsePrefs. A row of another firm is left alone. */
    async save(memberId: string, prefs: Prefs) {
      await db.insert(memberAlertPrefs).values({ memberId, attorneyId, prefs })
        .onConflictDoUpdate({ target: memberAlertPrefs.memberId, set: { prefs }, setWhere: eq(memberAlertPrefs.attorneyId, attorneyId) });
    },
  };
}

/** The referral a one-tap link points at, spending it once across all servers; null if it is no good. */
export async function spendLinkDb(db: Db, token: string, memberId: string, now = Date.now()): Promise<string | null> {
  const link = process.env.FFC_ALERT_LINK_SECRET ? readLink(token, memberId, now) : null; // no key = no links
  if (!link) return null;
  const [mine] = await db.insert(usedAlertLinks).values({ mac: link.mac, expiresAt: new Date(link.expires) }).onConflictDoNothing().returning();
  return mine ? link.referralId : null;
}

export const purgeUsedLinks = async (db: Db, now: number) => (await db.delete(usedAlertLinks).where(lt(usedAlertLinks.expiresAt, new Date(now))).returning()).length;
