// One case per person, in Postgres (the sample-store rules). Every change of who belongs to which case holds the case
// locks that sending takes, so a send and a merge cannot pass each other.
import { and, asc, eq, gte, inArray, isNull, ne, or, sql } from "drizzle-orm";
import * as schema from "../../db/schema";
import { DUPLICATE_DAYS, sameName, sharedContact } from "../duplicates";
import { isTestLead, TEST_KEY } from "../test-lead";
import { toLead } from "./rows";
import { isLive, type ReferralOutcome } from "../types";
import { creditDuplicatesIn } from "./ledger";
import { numberStopped } from "./do-not-contact";
import type { Db } from "./firm";
import { caseIds, lockKey } from "./referrals";

const { auditEvents, leads, notes, referrals } = schema;
type Row = typeof leads.$inferSelect;
export type MergeResult = "ok" | "nothing" | "not_same_person" | "both_referred";

const record = (tx: Db, leadId: string, actor: string, action: (typeof auditEvents.$inferInsert)["action"], detail: Record<string, string>) =>
  tx.insert(auditEvents).values({ leadId, actor, action, detail });
const get = async (tx: Db, id: string) => (await tx.select().from(leads).where(eq(leads.id, id)))[0] as Row | undefined;
const members = async (tx: Db, l: Row) => tx.select().from(leads).where(inArray(leads.id, await caseIds(tx, l.duplicateOf ?? l.id))).orderBy(asc(leads.createdAt));
const realLead = sql`(${leads.utm} ->> ${TEST_KEY}) is distinct from 'yes'`;
const isTest = (l: { utm?: unknown }) => (l.utm as Record<string, string> | undefined)?.[TEST_KEY] === "yes";
/** Leads sharing this one's number or email. A smoke-test lead matches nobody and nobody matches it. */
export function contactMatches(db: Db, l: Pick<Row, "id" | "phone" | "email"> & { utm?: unknown }, since?: Date) {
  const number = l.phone.replace(/\D/g, "").slice(-10), email = l.email.trim().toLowerCase();
  const same = [
    number.length === 10 ? sql`right(regexp_replace(${leads.phone}, '\\D', '', 'g'), 10) = ${number}` : undefined,
    email ? sql`lower(trim(${leads.email})) = ${email}` : undefined,
  ].filter(Boolean);
  return same.length && !isTest(l) ? db.select().from(leads).where(and(ne(leads.id, l.id), or(...same), realLead, since ? gte(leads.createdAt, since) : undefined)).orderBy(sql`${leads.createdAt} desc`) : Promise.resolve([] as Row[]);
}
/** Locks the cases of these leads, always in the same order. */
async function lockCases(tx: Db, ids: string[]) {
  for (;;) {
    const roots = async () => [...new Set((await tx.select({ id: leads.id, root: leads.duplicateOf }).from(leads).where(inArray(leads.id, ids))).map((x) => x.root ?? x.id))].sort();
    const want = await roots();
    for (const root of want) await lockKey(tx, `case:${root}`);
    if ((await roots()).join() === want.join()) return;
  }
}
const held = async (tx: Db, ids: string[]) =>
  (await tx.select().from(referrals).where(and(inArray(referrals.leadId, ids), isNull(referrals.revokedAt)))).filter((r) => isLive(r.outcome as ReferralOutcome));
const point = async (tx: Db, all: Row[], headId: string) => {
  for (const x of all) await tx.update(leads).set({ duplicateOf: x.id === headId ? null : headId }).where(eq(leads.id, x.id));
};
// The first lead of a case: the oldest clean one. A possible-spam submission never leads, so junk sent with someone's
// number cannot hold their real request; nor does one whose number asked to stop.
async function setHead(tx: Db, all: Row[]) {
  const rank: { x: Row; bad: number }[] = [];
  for (const x of all) rank.push({ x, bad: x.spamSuspect ? 2 : (await numberStopped(tx, x.phone)) ? 1 : 0 });
  const head = rank.sort((a, b) => a.bad - b.bad || a.x.createdAt.getTime() - b.x.createdAt.getTime())[0].x;
  await point(tx, all, head.id);
  return head;
}

/**
 * Intake: the same phone or email within 30 days. Same name = one case (staff can undo it); another name = a related
 * lead with its own case. Runs once per lead (case_checked_at); until it has, the lead cannot be sent to a firm.
 */
export function linkNewLead(db: Db, leadId: string, now = Date.now()) {
  return db.transaction(async (t) => {
    const tx = t as unknown as Db;
    const seen = await get(tx, leadId);
    if (!seen || isTestLead(toLead(seen))) return; // a test lead is never linked to a real person
    // Two requests from one person at the same moment: the second waits here and then sees the first.
    for (const key of [`phone:${seen.phone.replace(/\D/g, "").slice(-10)}`, `email:${seen.email.trim().toLowerCase()}`].filter((k) => !k.endsWith(":"))) await lockKey(tx, key);
    const matches = await contactMatches(tx, seen, new Date(now - DUPLICATE_DAYS * 86_400_000));
    await lockCases(tx, [leadId, ...matches.map((m) => m.id)]);
    const lead = (await get(tx, leadId))!;
    if (lead.caseCheckedAt) return;
    await tx.update(leads).set({ caseCheckedAt: new Date(now) }).where(eq(leads.id, leadId));
    const match = matches.find((x) => sameName(x.name, lead.name));
    if (!match) {
      const other = matches.find((x) => !x.spamSuspect);
      if (!other) return;
      const relatedTo = other.duplicateOf ?? other.id;
      await tx.update(leads).set({ relatedTo }).where(eq(leads.id, leadId));
      await record(tx, leadId, "system", "lead.related_linked", { with: relatedTo, matched: sharedContact(other, lead) });
      return;
    }
    const all = [...(await members(tx, (await get(tx, match.id))!)), lead];
    if (all.every((x) => x.spamSuspect)) return; // junk and junk: no case
    const head = await setHead(tx, all);
    await record(tx, leadId, "system", "lead.duplicate_linked", { primary: head.id, matched: sharedContact(match, lead) });
    const kept = (await held(tx, all.map((x) => x.id))).find((r) => r.acknowledgedAt);
    if (kept) {
      await tx.insert(notes).values({ leadId: kept.leadId, author: "system", body: "The same person sent another request (see Same person on this lead). It stays with this referral: not sent or billed again." });
      await record(tx, kept.leadId, "system", "note.added", {});
    }
  });
}

export function mergeCases(db: Db, leadId: string, otherId: string, actor: string, reason: string, nameDiffers = false): Promise<MergeResult> {
  return db.transaction(async (t): Promise<MergeResult> => {
    const tx = t as unknown as Db;
    await lockCases(tx, [leadId, otherId]);
    const a = await get(tx, leadId), b = await get(tx, otherId);
    if (!a || !b) return "nothing";
    if (isTest(a) || isTest(b)) return "not_same_person";
    const mine = await members(tx, a), theirs = await members(tx, b);
    if (mine.some((x) => x.id === b.id)) return "nothing";
    if (!sharedContact(a, b) || (!nameDiffers && !sameName(a.name, b.name))) return "not_same_person";
    if ((await held(tx, mine.map((x) => x.id))).length && (await held(tx, theirs.map((x) => x.id))).length) return "both_referred";
    const all = [...mine, ...theirs];
    await tx.update(leads).set({ relatedTo: null }).where(inArray(leads.id, all.map((x) => x.id)));
    const head = await setHead(tx, all);
    await creditDuplicatesIn(tx, all.map((x) => x.id), actor);
    await record(tx, leadId, actor, "lead.merged", { with: otherId, primary: head.id, reason, ...(nameDiffers ? { nameDiffers: "yes" } : {}) });
    return "ok";
  });
}

export function unmergeFromCase(db: Db, leadId: string, actor: string, reason: string): Promise<boolean> {
  return db.transaction(async (t) => {
    const tx = t as unknown as Db;
    await lockCases(tx, [leadId]);
    const l = await get(tx, leadId);
    const rest = l ? (await members(tx, l)).filter((x) => x.id !== leadId) : [];
    if (!l || !rest.length) return false;
    const was = l.duplicateOf ?? leadId;
    await tx.update(leads).set({ duplicateOf: null }).where(eq(leads.id, leadId));
    const head = await setHead(tx, rest);
    await record(tx, leadId, actor, "lead.unmerged", { from: was === leadId ? head.id : was, reason });
    return true;
  });
}

/** A stop was lifted for a new request: it leads its case, unless a firm already holds the person. */
export function leadsCase(db: Db, leadId: string) {
  return db.transaction(async (t) => {
    const tx = t as unknown as Db;
    await lockCases(tx, [leadId]);
    const l = await get(tx, leadId);
    const all = l ? await members(tx, l) : [];
    if (all.length > 1 && !(await held(tx, all.map((x) => x.id))).length) await point(tx, all, leadId);
  });
}
