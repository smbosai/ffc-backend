// The once-a-minute job with a database: queue what is due, take back what ran out of time, then send. Safe to run twice.
// Nothing is sent inside withTxDb (it may run its work a second time after a deadlock).
import { db, withTxDb } from "../../db";
import { beat } from "../ops/state";
import { firmRecipients } from "../repo/recipients";
import { ladderFrom } from "../repo/alerts";
import type { Db } from "../repo/firm";
import { sweepFollowUpsDb } from "../repo/followups";
import { cannotSend, flushOutbox, lateAssignments, sweepSteps, waitingDb, type Sender } from "../repo/sweep";
import { autoAssignOn, release } from "../routing/router";
import { store } from "../store";
import { firmNotifier } from "./notifier";

const plain = () => db() as unknown as Db; // single statements

/** `reassign`: only while auto-assign is on. Reminders and staff alerts always run. */
export async function runDbSweep(now = Date.now(), reassign = autoAssignOn(), sender: Sender = { notifier: firmNotifier(), members: (id) => firmRecipients(plain(), id), staffEmail: process.env.FFC_OPS_ALERT_EMAIL ?? "" }) {
  const swept = await withTxDb((d) => sweepSteps(d as unknown as Db, now));
  let released = 0;
  for (let page = reassign ? await lateAssignments(plain(), now) : []; page.length; page = await lateAssignments(plain(), now, page[page.length - 1].id)) {
    for (const r of page) {
      // release() takes it back only if still unanswered, then returns the lead to staff. Choosing the next firm by
      // itself needs the routing tables, which are not in the database yet.
      if (!(await release(r.id, r.leadId, "expired"))) continue;
      released++;
      await store.addNote(r.leadId, "system", "URGENT: the firm did not answer in time and the lead was taken back. Send it to another firm.");
    }
  }
  const followUps = await withTxDb((d) => sweepFollowUpsDb(d as unknown as Db, now));
  const sent = await flushOutbox(plain(), sender, now);
  await beat("sweep", now); // after the work: a sweep that fails every time must look stalled
  return { ...swept, released, followUps, sent };
}

export const dbLadder = async () => ({ waiting: await waitingDb(plain()), settings: await ladderFrom(plain()), notSending: cannotSend(firmNotifier()) });
