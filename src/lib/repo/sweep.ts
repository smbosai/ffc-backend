// The once-a-minute job with a database. Two runs at the same moment (or a run that dies half way) must neither remind
// twice nor take a lead back twice: every step claims its row with a conditional UPDATE in the same transaction as what
// it writes. Messages are only queued here; flushOutbox sends them after the commit.
import { and, eq, isNull, lt, lte, or, sql } from "drizzle-orm";
import { alertOutbox, attorneys, auditEvents, leads, referralAlerts, referrals } from "../../db/schema";
import { LINK_MINUTES, makeLink } from "../alerts/links";
import { firmSmsOn, type Message, type Notifier } from "../alerts/notifier";
import { onDuty } from "../alerts/prefs";
import { PRACTICES } from "../practices";
import { alertPrefs } from "./alerts";
import type { Db } from "./firm";

const SYSTEM = "system:alerts";
export const MAX_SEND_ATTEMPTS = 5;
const CLAIM_MS = 2 * 60_000;

/** Still waiting for the firm to answer. */
const unanswered = and(eq(referrals.outcome, "pending"), isNull(referrals.acknowledgedAt), isNull(referrals.revokedAt));

async function step(db: Db, now: number, kind: "reminder" | "staff_alert"): Promise<number> {
  const [due, claimed] = kind === "reminder" ? [referralAlerts.remindAt, referralAlerts.remindedAt] : [referralAlerts.staffAt, referralAlerts.staffAlertedAt];
  return db.transaction(async (t) => {
    const tx = t as unknown as Db;
    const rows = await tx.update(referralAlerts).set(kind === "reminder" ? { remindedAt: new Date(now) } : { staffAlertedAt: new Date(now) })
      .where(and(isNull(claimed), lte(due, new Date(now)), sql`exists (select 1 from ${referrals} where ${referrals.id} = ${referralAlerts.referralId} and ${unanswered})`))
      .returning({ referralId: referralAlerts.referralId, leadId: referralAlerts.leadId });
    for (const r of rows) {
      await tx.insert(alertOutbox).values({ referralId: r.referralId, kind }).onConflictDoNothing();
      await tx.insert(auditEvents).values({ leadId: r.leadId, actor: SYSTEM, action: kind === "reminder" ? "alert.reminder" : "alert.staff", detail: { referralId: r.referralId } });
    }
    return rows.length;
  });
}

/** Router assignments past their time. Sent by hand = never in this list. */
export const lateAssignments = (db: Db, now: number) =>
  db.select({ id: referrals.id, leadId: referrals.leadId }).from(referrals)
    .where(and(unanswered, eq(referrals.autoReassign, true), sql`${referrals.sentAt} + ${referrals.windowMs} * interval '1 millisecond' < ${new Date(now).toISOString()}::timestamptz`));

/** Reminders and staff alerts that are due. Queues them; sends nothing. */
export async function sweepSteps(db: Db, now: number) {
  return { reminded: await step(db, now, "reminder"), staffAlerted: await step(db, now, "staff_alert") };
}

/** The ladder as the staff screen shows it. */
export async function waitingDb(db: Db) {
  const rows = await db.select({ r: referrals, a: referralAlerts, firm: attorneys.firm, practice: leads.sourcePractice, state: leads.state })
    .from(referralAlerts).innerJoin(referrals, eq(referrals.id, referralAlerts.referralId)).innerJoin(attorneys, eq(attorneys.id, referrals.attorneyId))
    .innerJoin(leads, eq(leads.id, referrals.leadId)).where(unanswered).orderBy(referrals.sentAt);
  const minutes = (d: Date, from: Date) => Math.round((d.getTime() - from.getTime()) / 60_000);
  return rows.map(({ r, a, firm, practice, state }) => ({ referralId: r.id, leadId: r.leadId, attorneyId: r.attorneyId, firm, text: alertText(practice, state), sentAt: r.sentAt.toISOString(),
    autoReassign: r.autoReassign, remindMin: minutes(a.remindAt, r.sentAt), staffMin: minutes(a.staffAt, r.sentAt), remindedAt: a.remindedAt?.toISOString() ?? "", staffAlertedAt: a.staffAlertedAt?.toISOString() ?? "" }));
}

/** Only the type from our own list and the state: nothing the person typed. */
const alertText = (practice: string, state: string) => `New ${PRACTICES.find((p) => p.slug === practice)?.name ?? "accident"} lead in ${/^[A-Z]{2}$/.test(state) ? state : "your area"}`;

export interface Recipient { id: string; email: string; role: "owner" | "staff"; active: boolean }
export interface Sender { notifier: Notifier; members: (attorneyId: string) => Promise<Recipient[]>; staffEmail: string }

/** Why nothing can go out right now; "" if it can. Queued alerts wait, and are dropped once the firm has answered. */
export const cannotSend = (n: Notifier) => (n.name === "mock" ? "no email sender yet" : !process.env.FFC_ALERT_LINK_SECRET ? "FFC_ALERT_LINK_SECRET is not set" : !/^https:\/\//.test(process.env.FFC_APP_URL ?? "") ? "FFC_APP_URL is not https" : "");

export async function flushOutbox(db: Db, s: Sender, now = Date.now()): Promise<number> {
  if (cannotSend(s.notifier)) return 0;
  const claimed = await db.update(alertOutbox).set({ claimedUntil: new Date(now + CLAIM_MS), attempts: sql`${alertOutbox.attempts} + 1` })
    .where(and(isNull(alertOutbox.doneAt), lt(alertOutbox.attempts, MAX_SEND_ATTEMPTS), or(isNull(alertOutbox.claimedUntil), lt(alertOutbox.claimedUntil, new Date(now)))))
    .returning();
  let sent = 0;
  for (const o of claimed) {
    const mine = and(eq(alertOutbox.referralId, o.referralId), eq(alertOutbox.kind, o.kind));
    try {
      const [x] = await db.select({ r: referrals, firm: attorneys.firm, practice: leads.sourcePractice, state: leads.state }).from(referrals)
        .innerJoin(attorneys, eq(attorneys.id, referrals.attorneyId)).innerJoin(leads, eq(leads.id, referrals.leadId)).where(and(eq(referrals.id, o.referralId), unanswered));
      if (x) {
        const text = alertText(x.practice, x.state), done = new Set(o.sentTo);
        const send = async (key: string, m: Message) => {
          if (done.has(key)) return;
          await s.notifier.send(m);
          done.add(key);
          sent++;
          await db.update(alertOutbox).set({ sentTo: [...done] }).where(mine);
        };
        if (o.kind === "staff_alert") {
          if (!s.staffEmail) continue; // stays queued
          await send("staff", { channel: "email", to: s.staffEmail, text: `${x.firm} has not answered: ${text}.${x.r.autoReassign ? "" : " It was sent by hand and will not move by itself."}` });
        } else {
          const active = (await s.members(x.r.attorneyId)).filter((m) => m.active);
          const prefs = alertPrefs(db, x.r.attorneyId);
          const body = (id: string) => `FaultFreeClaims: ${o.kind === "reminder" ? "Reminder. " : ""}${text}. Open: ${makeLink(o.referralId, id, now)} (works once, for ${LINK_MINUTES} minutes)`;
          for (const m of active) {
            const p = await prefs.of(m.id);
            if (!onDuty(p, now)) continue;
            if (p.email) await send(`${m.id}:email`, { channel: "email", to: m.email, text: body(m.id) });
            if (p.sms && p.phone && firmSmsOn()) await send(`${m.id}:sms`, { channel: "sms", to: p.phone, text: body(m.id) });
          }
          // Nobody on duty or reachable: every active owner, so a lead is never silent.
          if (!done.size) for (const m of active.filter((a) => a.role === "owner")) await send(`${m.id}:email`, { channel: "email", to: m.email, text: body(m.id) });
          if (!done.size) continue; // nobody to tell: tried again, and staff are alerted by the ladder
        }
      }
      await db.update(alertOutbox).set({ doneAt: new Date(now) }).where(mine);
    } catch (e) {
      console.error("alert send failed", o.referralId, o.kind, e instanceof Error ? e.name : ""); // never an address
    }
  }
  return sent;
}
