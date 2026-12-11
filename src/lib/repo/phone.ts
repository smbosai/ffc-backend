// Presence and calls in Postgres: the same rules as ../phone/store (sample data). Every change of a call's state is one
// conditional UPDATE, so of two people only one gets it. Caller numbers are PII: never log them.
import { and, desc, eq, inArray, ne, or, sql } from "drizzle-orm";
import { agentPresence, auditEvents, notes, phoneCalls, user } from "../../db/schema";
import type { Action, ActionError } from "../phone/store";
import { TRANSFER_TARGETS, type Call, type Disposition, type Presence } from "../phone/types";
import { view } from "../phone/view";
import { telephony } from "../telephony/provider";
import type { AuditAction } from "../types";
import type { Db } from "./firm";

const uuid = /^[0-9a-f-]{36}$/i;
type Row = typeof phoneCalls.$inferSelect;
const toCall = ({ fromNumber, startedAt, answeredAt, endedAt, ...r }: Row): Call =>
  ({ ...r, from: fromNumber, startedAt: startedAt.toISOString(), answeredAt: answeredAt?.toISOString() ?? null, endedAt: endedAt?.toISOString() ?? null });
const audit = (db: Db, actor: string, action: AuditAction, detail: Record<string, string>, leadId: string | null = null) => db.insert(auditEvents).values({ leadId, actor, action, detail });
const open = or(eq(phoneCalls.state, "active"), and(eq(phoneCalls.state, "ended"), eq(phoneCalls.disposition, "")));

export const presenceDb = async (db: Db, id: string): Promise<Presence> => (await db.select().from(agentPresence).where(eq(agentPresence.agentId, id)))[0]?.presence ?? "away";
const put = (db: Db, id: string, presence: Presence) => db.insert(agentPresence).values({ agentId: id, presence }).onConflictDoUpdate({ target: agentPresence.agentId, set: { presence } });
/** Staff who said Available and can still sign in. */
const available = async (db: Db) => (await db.select({ id: agentPresence.agentId }).from(agentPresence).innerJoin(user, eq(user.id, agentPresence.agentId))
  .where(and(eq(agentPresence.presence, "available"), inArray(user.role, ["admin", "agent"]), sql`${user.active} is distinct from false`))).map((x) => x.id);
const nobodyFor = (declinedBy: string[], free: string[]) => !free.some((a) => !declinedBy.includes(a));

export async function setPresenceDb(db: Db, id: string, p: Presence) {
  await put(db, id, p);
  await audit(db, id, "phone.presence", { presence: p });
  const free = await available(db);
  for (const c of await db.select().from(phoneCalls).where(eq(phoneCalls.state, "ringing")))
    if (nobodyFor(c.declinedBy, free)) await db.update(phoneCalls).set({ state: "to_ai" }).where(and(eq(phoneCalls.id, c.id), eq(phoneCalls.state, "ringing")));
}

/** A call arrives: people if anyone is Available, otherwise the AI agent. */
export async function ringDb(db: Db, from: string, lang: "en" | "es"): Promise<Call> {
  const [c] = await db.insert(phoneCalls).values({ fromNumber: from, lang, state: (await available(db)).length ? "ringing" : "to_ai" }).returning();
  return toCall(c);
}

export const callDb = async (db: Db, id: string) => {
  const [c] = uuid.test(id) ? await db.select().from(phoneCalls).where(eq(phoneCalls.id, id)) : [];
  return c ? toCall(c) : null;
};
const myOpen = async (db: Db, me: string) => (await db.select().from(phoneCalls).where(and(eq(phoneCalls.agentId, me), open)).limit(1))[0];

export async function boardDb(db: Db, me: string) {
  const presence = await presenceDb(db, me);
  const current = await myOpen(db, me);
  const ringing = presence === "available"
    ? (await db.select().from(phoneCalls).where(and(eq(phoneCalls.state, "ringing"), sql`not ${phoneCalls.declinedBy} ? ${me}`)).orderBy(phoneCalls.startedAt).limit(1))[0] : undefined;
  const log = await db.select().from(phoneCalls).where(ne(phoneCalls.state, "ringing")).orderBy(desc(phoneCalls.startedAt)).limit(20);
  return { presence, ringing: ringing ? view(toCall(ringing), me) : null, current: current ? view(toCall(current), me) : null, log: log.map((c) => view(toCall(c), me)) };
}

export async function actDb(db: Db, id: string, action: Action, me: { id: string; name: string }, o: { on?: boolean; to?: string; disposition?: Disposition; notes?: string } = {}): Promise<Call | ActionError> {
  const c = await callDb(db, id);
  if (!c) return "not_found";
  const change = async (set: Partial<Row>, ...where: Parameters<typeof and>) => (await db.update(phoneCalls).set(set).where(and(eq(phoneCalls.id, id), ...where)).returning())[0];
  const ringing = eq(phoneCalls.state, "ringing");
  if (action === "answer") {
    if (c.state !== "ringing") return "wrong_state";
    if (await myOpen(db, me.id)) return "busy"; // finish the last call first
    // The same person answering two calls at once passes the check above; the one-open-call index stops the second.
    const got = await change({ state: "active", agentId: me.id, agentName: me.name, answeredAt: new Date() }, ringing)
      .catch((e: { code?: string; cause?: { code?: string } }) => { if ((e.code ?? e.cause?.code) !== "23505") throw e; return "second" as const; });
    if (got === "second") return "busy";
    if (!got) return "wrong_state"; // someone else answered
    await put(db, me.id, "busy");
    await telephony().answer(id, me.id);
    await audit(db, me.id, "phone.answered", { callId: id });
    return toCall(got);
  }
  if (action === "decline") {
    let got = await change({ declinedBy: sql`${phoneCalls.declinedBy} || ${JSON.stringify([me.id])}::jsonb` as never }, ringing);
    if (!got) return "wrong_state";
    if (nobodyFor(got.declinedBy, await available(db))) got = (await change({ state: "declined" }, ringing)) ?? got;
    await telephony().decline(id, me.id);
    await audit(db, me.id, "phone.declined", { callId: id });
    return toCall(got);
  }
  if (c.agentId !== me.id) return "not_yours";
  const mine = eq(phoneCalls.agentId, me.id);
  if (action === "wrapup") {
    if (c.state !== "ended" || c.disposition) return "wrong_state";
    const d = c.leadId ? "lead_created" : o.disposition;
    if (!d || (d === "lead_created" && !c.leadId)) return "missing_disposition";
    const text = (o.notes ?? c.notes).slice(0, 4000);
    const got = await change({ disposition: d, notes: text }, mine, eq(phoneCalls.state, "ended"), eq(phoneCalls.disposition, ""));
    if (!got) return "wrong_state";
    await put(db, me.id, "available");
    if (c.leadId && text.trim()) await db.insert(notes).values({ leadId: c.leadId, author: me.id, body: text.trim() });
    await audit(db, me.id, "phone.disposition", { callId: id, disposition: d }, c.leadId || null);
    return toCall(got);
  }
  const live = eq(phoneCalls.state, "active");
  if (c.state !== "active") return "wrong_state";
  let set: Partial<Row>, tell: () => Promise<unknown>; // the provider is told only once the change is ours
  if (action === "mute") { set = { muted: Boolean(o.on) }; tell = () => telephony().mute(id, Boolean(o.on)); }
  else if (action === "hold") { set = { held: Boolean(o.on) }; tell = () => telephony().hold(id, Boolean(o.on)); }
  else if (action === "transfer") {
    const to = o.to;
    if (!to || !Object.hasOwn(TRANSFER_TARGETS, to)) return "unknown_target";
    tell = () => telephony().transfer(id, to);
    set = { state: "ended", endedAt: new Date(), transferredTo: TRANSFER_TARGETS[to as keyof typeof TRANSFER_TARGETS] };
  } else { tell = () => telephony().hangUp(id); set = { state: "ended", endedAt: new Date() }; }
  const got = await change(set, mine, live);
  if (!got) return "wrong_state";
  await tell();
  if (got.state === "ended") await audit(db, me.id, "phone.ended", { callId: id, how: action });
  return toCall(got);
}

/** The lead made on a call, recorded once and only by the person on the call. */
export const linkLeadDb = async (db: Db, id: string, agentId: string, leadId: string) => {
  await db.update(phoneCalls).set({ leadId }).where(and(eq(phoneCalls.id, id), eq(phoneCalls.agentId, agentId), eq(phoneCalls.leadId, "")));
};

/** Part of a deletion request: these numbers and what was typed about them go. */
export async function eraseCallRows(db: Db, numbers: string[]) {
  const tails = [...new Set(numbers.map((n) => n.replace(/\D/g, "").slice(-10)).filter(Boolean))];
  if (tails.length) await db.update(phoneCalls).set({ fromNumber: "", notes: "" }).where(inArray(sql`right(regexp_replace(${phoneCalls.fromNumber}, '[^0-9]', '', 'g'), 10)`, tails));
}
