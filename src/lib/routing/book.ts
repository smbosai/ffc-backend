// The router's memory: one record per lead, each firm's place in the rotation, and the leads noted but not processed.
// In memory with sample data, in lead_routing / firm_turns with a database. Anything that two runs could do at once
// (claiming a lead, ending a hold, marking a call, moving the rotation) is a single conditional write in both.
import { and, asc, count, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { db } from "../../db";
import { attorneys, firmTurns, leadRouting, referrals } from "../../db/schema";
import { usingDatabase } from "../mode";
import type { Outcome } from "./qualify";

export interface Routing {
  leadId: string; submittedAt: string; qualifiedAt: string | null; assignedAt: string | null; acknowledgedAt: string | null;
  outcome: Outcome | "error"; reasons: string[]; attorneyId: string; firm: string; queue: string; // queue "" = not waiting for staff
  reassigned: number;
  queuedAt?: string; retryAt?: string; // retryAt: when a lead waiting for firms to open is tried again
  retryTz?: string; warmCallAt?: string; // the opening firm's time zone; when staff made the warm call
  heldSince?: string; // first time it was held: the hold limit counts from here, however often it is retried
}
export interface Turn { credit: number; last: number; lastAt: string | null }
export const LISTED = 500; // as many as the staff lead list shows
const PENDING = "pending";

export interface Book {
  get(leadId: string): Promise<Routing | undefined>;
  /** The newest records, for the staff screens. */
  recent(): Promise<Routing[]>;
  /** Every record in one queue. */
  inQueue(queue: string): Promise<Routing[]>;
  /** True if this call is the one that gets to process the lead. */
  claim(r: Routing): Promise<boolean>;
  save(r: Routing): Promise<void>;
  forget(leadId: string): Promise<void>;
  /** Take the lead out of a queue. False if it had already left it. */
  take(leadId: string, queue: string): Promise<boolean>;
  markCalled(leadId: string, queue: string, at: string): Promise<boolean>;
  expect(leadId: string): Promise<void>;
  pending(): Promise<string[]>;
  done(leadId: string): Promise<void>;
  turns(): Promise<Map<string, Turn>>;
  /** Add to each firm's rotation credit; `taker` is stamped as having had the turn. */
  move(by: Map<string, number>, taker?: string): Promise<void>;
  assigned(attorneyId: string, at: string): Promise<void>;
  assignedSince(since: number): Promise<number>;
}

type Memory = { records: Map<string, Routing>; turns: Map<string, Turn>; times: number[]; seq: number; pending: Set<string> };
const g = globalThis as unknown as { __ffcRouting?: Memory };
const mem = (): Memory => (g.__ffcRouting ??= { records: new Map(), turns: new Map(), times: [], seq: 0, pending: new Set() });
const turnOf = (id: string) => mem().turns.get(id) ?? { credit: 0, last: 0, lastAt: null };

/** Sample data only: the records as they stand. */
export const sampleRecords = () => [...mem().records.values()];

const memory: Book = {
  get: async (id) => mem().records.get(id),
  recent: async () => sampleRecords(),
  inQueue: async (queue) => sampleRecords().filter((r) => r.queue === queue),
  claim: async (r) => { if (mem().records.has(r.leadId)) return false; mem().records.set(r.leadId, r); return true; },
  save: async (r) => { mem().records.set(r.leadId, r); },
  forget: async (id) => { mem().records.delete(id); },
  take: async (id, queue) => { const r = mem().records.get(id); if (!r || r.queue !== queue) return false; r.queue = ""; return true; },
  markCalled: async (id, queue, at) => { const r = mem().records.get(id); if (!r || r.queue !== queue || r.warmCallAt) return false; r.warmCallAt = at; return true; },
  expect: async (id) => { mem().pending.add(id); },
  pending: async () => [...mem().pending],
  done: async (id) => { mem().pending.delete(id); },
  turns: async () => mem().turns,
  move: async (by, taker) => {
    for (const [id, n] of by) mem().turns.set(id, { ...turnOf(id), credit: turnOf(id).credit + n });
    if (taker) mem().turns.set(taker, { ...turnOf(taker), last: ++mem().seq });
  },
  assigned: async (id, at) => { mem().turns.set(id, { ...turnOf(id), lastAt: at }); mem().times.push(Date.now()); },
  assignedSince: async (since) => (mem().times = mem().times.filter((t) => t > since)).length,
};

type Row = typeof leadRouting.$inferSelect;
const iso = (d: Date | null) => d?.toISOString();
const date = (s: string | null | undefined) => (s ? new Date(s) : null);
const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const read = ({ r, firm }: { r: Row; firm: string | null }): Routing => ({
  leadId: r.leadId, submittedAt: r.submittedAt.toISOString(), qualifiedAt: iso(r.qualifiedAt) ?? null, assignedAt: iso(r.assignedAt) ?? null,
  acknowledgedAt: iso(r.acknowledgedAt) ?? null, outcome: r.outcome as Routing["outcome"], reasons: r.reasons, attorneyId: r.attorneyId ?? "", firm: firm ?? "",
  queue: r.queue, reassigned: r.reassigned, queuedAt: iso(r.queuedAt), retryAt: iso(r.retryAt), retryTz: r.retryTz ?? undefined, warmCallAt: iso(r.warmCallAt), heldSince: iso(r.heldSince),
});
const write = (r: Routing) => ({
  submittedAt: new Date(r.submittedAt), qualifiedAt: date(r.qualifiedAt), assignedAt: date(r.assignedAt), acknowledgedAt: date(r.acknowledgedAt),
  outcome: r.outcome, reasons: r.reasons, attorneyId: r.attorneyId || null, queue: r.queue, reassigned: r.reassigned, queuedAt: date(r.queuedAt),
  retryAt: date(r.retryAt), retryTz: r.retryTz ?? null, warmCallAt: date(r.warmCallAt), heldSince: date(r.heldSince),
});
const rows = () => db().select({ r: leadRouting, firm: attorneys.firm }).from(leadRouting).leftJoin(attorneys, eq(attorneys.id, leadRouting.attorneyId));

const database: Book = {
  get: async (id) => {
    if (!uuidRe.test(id)) return undefined;
    const [row] = await rows().where(eq(leadRouting.leadId, id));
    return row && row.r.queue !== PENDING ? read(row) : undefined;
  },
  recent: async () => (await rows().where(sql`${leadRouting.queue} <> ${PENDING}`).orderBy(desc(leadRouting.submittedAt)).limit(LISTED)).map(read),
  inQueue: async (queue) => {
    const out: Routing[] = [];
    for (let after: string | undefined; ; ) {
      const page = await rows().where(and(eq(leadRouting.queue, queue), after ? gt(leadRouting.leadId, after) : undefined)).orderBy(asc(leadRouting.leadId)).limit(LISTED);
      out.push(...page.map(read));
      if (page.length < LISTED) return out;
      after = page[page.length - 1].r.leadId;
    }
  },
  claim: async (r) => (await db().insert(leadRouting).values({ leadId: r.leadId, ...write(r) })
    .onConflictDoUpdate({ target: leadRouting.leadId, set: write(r), setWhere: eq(leadRouting.queue, PENDING) }).returning({ id: leadRouting.leadId })).length > 0,
  save: async (r) => { await db().insert(leadRouting).values({ leadId: r.leadId, ...write(r) }).onConflictDoUpdate({ target: leadRouting.leadId, set: write(r) }); },
  forget: async (id) => { await db().delete(leadRouting).where(eq(leadRouting.leadId, id)); },
  take: async (id, queue) => uuidRe.test(id) && (await db().update(leadRouting).set({ queue: "" }).where(and(eq(leadRouting.leadId, id), eq(leadRouting.queue, queue))).returning({ id: leadRouting.leadId })).length > 0,
  markCalled: async (id, queue, at) => uuidRe.test(id) && (await db().update(leadRouting).set({ warmCallAt: new Date(at) })
    .where(and(eq(leadRouting.leadId, id), eq(leadRouting.queue, queue), isNull(leadRouting.warmCallAt))).returning({ id: leadRouting.leadId })).length > 0,
  expect: async (id) => { await db().insert(leadRouting).values({ leadId: id, queue: PENDING }).onConflictDoNothing(); },
  pending: async () => (await database.inQueue(PENDING)).map((r) => r.leadId),
  done: async (id) => { await db().delete(leadRouting).where(and(eq(leadRouting.leadId, id), eq(leadRouting.queue, PENDING))); }, // still pending = never claimed
  turns: async () => new Map((await db().select().from(firmTurns)).map((t) => [t.attorneyId, { credit: t.credit, last: t.turn?.getTime() ?? 0, lastAt: iso(t.lastAssignedAt) ?? null }])),
  move: async (by, taker) => {
    for (const [attorneyId, n] of by) {
      const turn = attorneyId === taker ? { turn: new Date() } : {};
      await db().insert(firmTurns).values({ attorneyId, credit: n, ...turn }).onConflictDoUpdate({ target: firmTurns.attorneyId, set: { credit: sql`${firmTurns.credit} + ${n}`, ...turn } });
    }
  },
  assigned: async (attorneyId, at) => {
    await db().insert(firmTurns).values({ attorneyId, lastAssignedAt: new Date(at) }).onConflictDoUpdate({ target: firmTurns.attorneyId, set: { lastAssignedAt: new Date(at) } });
  },
  assignedSince: async (since) => (await db().select({ n: count() }).from(referrals).where(and(eq(referrals.sentBy, "system:router"), gt(referrals.sentAt, new Date(since)))))[0].n,
};

export const book = (): Book => (usingDatabase() ? database : memory);
