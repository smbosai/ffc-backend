// Reminders and the "late updates" list with a database: the same rules as ../messaging/followups (sample data).
// Filtered in SQL, never through the capped lead list. They stop when the answer is final, the referral is taken back,
// the lead leaves "sent to attorney", or the firm is paused.
import { sql, type SQL } from "drizzle-orm";
import { auditEvents, firmMessages } from "../../db/schema";
import { FOLLOW_UP_HOURS, NUDGE, PROMPT } from "../messaging/update-rules";
import type { Db } from "./firm";
import { lockCase } from "./referrals";

const BATCH = 200;
const rowsOf = async <T>(db: Db, query: SQL) => ((await db.execute(query)) as unknown as { rows: T[] }).rows;
const stamp = (now: number) => sql`${new Date(now).toISOString()}::timestamptz`;

/** Referrals still waiting for a final answer, with a firm that is receiving. */
const open = (now: number) => sql`referrals r join leads l on l.id = r.lead_id and l.status = 'sent_to_attorney'
  join attorneys a on a.id = r.attorney_id and a.active
  left join firm_settings s on s.attorney_id = r.attorney_id
  left join referral_followups f on f.referral_id = r.id
  where r.acknowledged_at is not null and r.revoked_at is null and r.outcome not in ('signed', 'declined', 'expired', 'withdrawn')
    and (s.pause is null or (coalesce(s.pause ->> 'resumeOn', '') <> '' and s.pause ->> 'resumeOn' <= ${new Date(now).toISOString().slice(0, 10)}))`;
/** How many reminder times have passed since the firm acknowledged. */
const due = (now: number) => sql.join(FOLLOW_UP_HOURS.map((h) => sql`(r.acknowledged_at <= ${stamp(now - h * 3600_000)})::int`), sql` + `);

type Due = { id: string; leadId: string; due: number };

/** Posts at most one reminder per referral per step. Safe to run twice, and on two servers at once. */
export async function sweepFollowUpsDb(db: Db, now: number): Promise<number> {
  let n = 0;
  for (let after = "00000000-0000-0000-0000-000000000000"; ; ) {
    const page = await rowsOf<Due>(db, sql`select r.id, r.lead_id as "leadId", ${due(now)} as due from ${open(now)}
      and r.id > ${after} and ${due(now)} > coalesce(f.step, 0) order by r.id limit ${BATCH}`);
    for (const x of page) {
      n += await db.transaction(async (t) => {
        const tx = t as unknown as Db;
        if (!(await lockCase(tx, x.leadId))) return 0;
        // Read again under the lock, and claim the step: only one runner posts it.
        const mine = await rowsOf(tx, sql`insert into referral_followups (referral_id, step)
          select r.id, ${x.due} from ${open(now)} and r.id = ${x.id}
          on conflict (referral_id) do update set step = excluded.step where referral_followups.step < excluded.step returning 1 as ok`);
        if (!mine.length) return 0;
        await tx.insert(firmMessages).values({ referralId: x.id, from: "system", author: "Reminder", body: PROMPT });
        await tx.insert(auditEvents).values({ leadId: x.leadId, actor: "system:followups", action: "followup.prompted", detail: { referralId: x.id, step: String(x.due) } });
        return 1;
      });
    }
    if (page.length < BATCH) return n;
    after = page[page.length - 1].id;
  }
}

/** Late = a reminder time has passed and the firm has said nothing since it came due. Longest waiting first. */
export async function overdueDb(db: Db, now: number) {
  const since = sql`case ${due(now)} ${sql.join(FOLLOW_UP_HOURS.map((h, i) => sql`when ${sql.raw(String(i + 1))} then r.acknowledged_at + make_interval(hours => ${sql.raw(String(h))})`), sql` `)} end`;
  const rows = await rowsOf<{ leadId: string; referralId: string; firm: string; ack: string | Date; last: string | Date | null; nudged: string | Date | null }>(db, sql`
    select r.lead_id as "leadId", r.id as "referralId", a.firm, r.acknowledged_at as ack, f.nudged_at as nudged,
      (select max(m.at) from firm_messages m where m.referral_id = r.id and m.sender = 'firm') as last
    from ${open(now)} and ${due(now)} > 0
      and not exists (select 1 from firm_messages m where m.referral_id = r.id and m.sender = 'firm' and m.at >= ${since})
    order by r.acknowledged_at limit ${BATCH}`);
  const iso = (d: string | Date | null) => (d ? new Date(d).toISOString() : null);
  return rows.map((x) => ({ leadId: x.leadId, referralId: x.referralId, firm: x.firm, daysSinceAck: Math.floor((now - new Date(x.ack).getTime()) / 86_400_000), lastFirmAt: iso(x.last), nudgedAt: iso(x.nudged) }));
}

/** Staff ask a firm for an update, once a day. */
export function nudgeDb(db: Db, referralId: string, staffId: string, now: number): Promise<"ok" | "not_found" | "too_soon"> {
  if (!/^[0-9a-f-]{36}$/i.test(referralId)) return Promise.resolve("not_found");
  return db.transaction(async (t) => {
    const tx = t as unknown as Db;
    const find = async () => (await rowsOf<{ leadId: string }>(tx, sql`select r.lead_id as "leadId" from ${open(now)} and r.id = ${referralId}`))[0];
    const seen = await find();
    if (!seen || !(await lockCase(tx, seen.leadId)) || !(await find())) return "not_found";
    const mine = await rowsOf(tx, sql`insert into referral_followups (referral_id, nudged_at) values (${referralId}, ${stamp(now)})
      on conflict (referral_id) do update set nudged_at = excluded.nudged_at where referral_followups.nudged_at is null or referral_followups.nudged_at <= ${stamp(now - 24 * 3600_000)} returning 1 as ok`);
    if (!mine.length) return "too_soon";
    await tx.insert(firmMessages).values({ referralId, from: "system", author: "FaultFreeClaims", body: NUDGE });
    await tx.insert(auditEvents).values({ leadId: seen.leadId, actor: staffId, action: "followup.nudged", detail: { referralId } });
    return "ok";
  });
}
