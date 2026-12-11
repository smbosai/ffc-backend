// The once-a-minute job with a database. Two runs at the same moment (or a run that dies half way) must neither remind
// twice nor take a lead back twice: every step claims its row with a conditional UPDATE in the same transaction as what
// it writes. Messages are only queued here; flushOutbox sends them after the commit.
import { firmAlertLine } from "../mail-templates";
import { and, eq, gt, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { alertOutbox, attorneys, auditEvents, leads, referralAlerts, referrals } from "../../db/schema";
import { LINK_MINUTES, makeLink } from "../alerts/links";
import type { Message, Notifier } from "../alerts/notifier";
import { onDuty } from "../alerts/prefs";
import { PRACTICES } from "../practices";
import { alertPrefs } from "./alerts";
import type { Db } from "./firm";

const SYSTEM = "system:alerts";
export const MAX_SEND_ATTEMPTS = 5;
const CLAIM_MS = 2 * 60_000;
/** Rows handled per statement. The sweeper has its own queries: the staff list is capped and must never decide this. */
export const BATCH = 200;

/** Still waiting for the firm to answer. */
const unanswered = and(eq(referrals.outcome, "pending"), isNull(referrals.acknowledgedAt), isNull(referrals.revokedAt));

async function step(db: Db, now: number, kind: "reminder" | "staff_alert"): Promise<number> {
  const [due, claimed] = kind === "reminder" ? [referralAlerts.remindAt, referralAlerts.remindedAt] : [referralAlerts.staffAt, referralAlerts.staffAlertedAt];
  const open = and(isNull(claimed), lte(due, new Date(now)), sql`exists (select 1 from ${referrals} where ${referrals.id} = ${referralAlerts.referralId} and ${unanswered})`);
  let total = 0;
  for (;;) {
    const n = await db.transaction(async (t) => {
      const tx = t as unknown as Db;
      const batch = tx.select({ id: referralAlerts.referralId }).from(referralAlerts).where(open).orderBy(referralAlerts.referralId).limit(BATCH);
      // The conditions are repeated outside the subquery: a run that lost the race updates nothing.
      const rows = await tx.update(referralAlerts).set(kind === "reminder" ? { remindedAt: new Date(now) } : { staffAlertedAt: new Date(now) })
        .where(and(inArray(referralAlerts.referralId, batch), open)).returning({ referralId: referralAlerts.referralId, leadId: referralAlerts.leadId });
      if (!rows.length) return 0;
      await tx.insert(alertOutbox).values(rows.map((r) => ({ referralId: r.referralId, kind }))).onConflictDoNothing();
      await tx.insert(auditEvents).values(rows.map((r) => ({ leadId: r.leadId, actor: SYSTEM, action: kind === "reminder" ? ("alert.reminder" as const) : ("alert.staff" as const), detail: { referralId: r.referralId } })));
      return rows.length;
    });
    total += n;
    if (n < BATCH) return total;
  }
}

/** Router assignments past their time. Sent by hand = never in this list. */
export const lateAssignments = (db: Db, now: number, after = "") =>
  db.select({ id: referrals.id, leadId: referrals.leadId }).from(referrals)
    .where(and(unanswered, eq(referrals.autoReassign, true), sql`${referrals.sentAt} + ${referrals.windowMs} * interval '1 millisecond' < ${new Date(now).toISOString()}::timestamptz`, after ? gt(referrals.id, after) : undefined))
    .orderBy(referrals.id).limit(BATCH); // paged by id: pass the last one to get the next page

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
export const cannotSend = (n: Notifier) => (n.name === "mock" ? "email is not configured (MAILGUN_API_KEY and FFC_FIRM_ALERT_FROM)" : !process.env.FFC_ALERT_LINK_SECRET ? "FFC_ALERT_LINK_SECRET is not set" : !/^https:\/\//.test(process.env.FFC_APP_URL ?? "") ? "FFC_APP_URL is not https" : "");

export async function flushOutbox(db: Db, s: Sender, now = Date.now()): Promise<number> {
  if (cannotSend(s.notifier)) return 0;
  const free = and(isNull(alertOutbox.doneAt), lt(alertOutbox.attempts, MAX_SEND_ATTEMPTS), or(isNull(alertOutbox.claimedUntil), lt(alertOutbox.claimedUntil, new Date(now))));
  const claimed = await db.update(alertOutbox).set({ claimedUntil: new Date(now + CLAIM_MS), attempts: sql`${alertOutbox.attempts} + 1` })
    .where(and(sql`(${alertOutbox.referralId}, ${alertOutbox.kind}) in (select referral_id, kind from alert_outbox where done_at is null and attempts < ${MAX_SEND_ATTEMPTS} and (claimed_until is null or claimed_until < ${new Date(now).toISOString()}::timestamptz) order by claimed_until nulls first, created_at limit ${BATCH})`, free))
    .returning(); // one batch a run: a serverless function must finish
  let sent = 0;
  for (const o of claimed) {
    const mine = and(eq(alertOutbox.referralId, o.referralId), eq(alertOutbox.kind, o.kind));
    // Nobody to write to yet is not a failed send: it does not use up an attempt, so the alert goes out once there is.
    const wait = () => db.update(alertOutbox).set({ attempts: sql`${alertOutbox.attempts} - 1` }).where(mine);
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
          if (!s.staffEmail) { await wait(); continue; }
          await send("staff", { channel: "email", to: s.staffEmail, text: `${x.firm} has not answered: ${text}.${x.r.autoReassign ? "" : " It was sent by hand and will not move by itself."}` });
        } else {
          const active = (await s.members(x.r.attorneyId)).filter((m) => m.active);
          const prefs = alertPrefs(db, x.r.attorneyId);
          const body = (id: string) => {
            const alert = { head: `FaultFreeClaims: ${o.kind === "reminder" ? "Reminder. " : ""}${text}`, url: makeLink(o.referralId, id, now), note: `(works once, for ${LINK_MINUTES} minutes)` };
            return { text: firmAlertLine(alert), alert };
          };
          for (const m of active) {
            const p = await prefs.of(m.id);
            if (!onDuty(p, now)) continue;
            if (p.email) await send(`${m.id}:email`, { channel: "email", to: m.email, ...body(m.id) }); // texts: off (counsel)
          }
          // Nobody on duty or reachable: every active owner, so a lead is never silent.
          if (!done.size) for (const m of active.filter((a) => a.role === "owner")) await send(`${m.id}:email`, { channel: "email", to: m.email, ...body(m.id) });
          if (!done.size) { await wait(); continue; } // staff are alerted by the ladder
        }
      }
      await db.update(alertOutbox).set({ doneAt: new Date(now) }).where(mine);
    } catch (e) {
      console.error("alert send failed", o.referralId, o.kind, e instanceof Error ? e.name : ""); // never an address
    }
  }
  return sent;
}
