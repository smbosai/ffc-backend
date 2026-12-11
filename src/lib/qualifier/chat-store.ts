// Where web chats are kept: memory on sample data, Postgres with a database. A turn takes the conversation (so a
// second request for it is "busy"), then puts it back. `put` never creates one, so a turn that was running while the
// person's details were erased cannot bring the transcript back.
import { and, asc, eq, isNull, lt, or } from "drizzle-orm";
import { db } from "../../db";
import { chatSessions } from "../../db/schema";
import { usingDatabase } from "../mode";
import type { Db } from "../repo/firm";
import type { ChatState } from "./chat";

export interface Chats {
  take(key: string): Promise<{ leadId: string; state: ChatState } | "busy" | null>;
  /** Starts one, already taken. False if the key has one. */
  open(key: string, leadId: string, state: ChatState): Promise<boolean>;
  put(key: string, state: ChatState): Promise<void>;
  states(leadId: string): Promise<ChatState[]>;
  erase(leadId: string): Promise<void>;
}

const TTL_MS = 2 * 3600_000; // the same window step 2 stays open
const KEEP = 500; // finished transcripts kept for staff
interface Held { key: string; leadId: string; state: ChatState; busy: boolean; at: number }
const g = globalThis as unknown as { __ffcChat?: Map<string, Held>; __ffcChatOld?: Held[] };
const old = (): Held[] => (g.__ffcChatOld ??= []);
function live(): Map<string, Held> {
  const m = (g.__ffcChat ??= new Map<string, Held>());
  for (const [k, s] of m) {
    if (s.busy || Date.now() - s.at < TTL_MS) continue;
    m.delete(k);
    old().push(s);
    if (old().length > KEEP) old().shift();
  }
  return m;
}
// An evicted conversation is still known by its key, so a late "stop" from an old tab is recorded.
const held = (key: string) => live().get(key) ?? old().find((x) => x.key === key);

export const memoryChats: Chats = {
  async take(key) {
    const s = held(key);
    if (!s) return null;
    if (s.busy) return "busy";
    s.busy = true;
    return { leadId: s.leadId, state: s.state };
  },
  async open(key, leadId, state) {
    if (held(key)) return false;
    live().set(key, { key, leadId, state, busy: true, at: Date.now() });
    return true;
  },
  async put(key, state) {
    const s = held(key);
    if (s) Object.assign(s, { state, busy: false });
  },
  async states(leadId) {
    return [...old(), ...live().values()].filter((s) => s.leadId === leadId).map((s) => s.state);
  },
  async erase(leadId) {
    const m = live();
    for (const [k, s] of m) if (s.leadId === leadId) m.delete(k);
    old().splice(0, old().length, ...old().filter((s) => s.leadId !== leadId));
  },
};

const BUSY_MS = 60_000;
export const dbChats = (d: () => Db): Chats => ({
  async take(key) {
    // One conditional update: of two requests, one gets the row.
    const [got] = await d().update(chatSessions).set({ busyUntil: new Date(Date.now() + BUSY_MS) })
      .where(and(eq(chatSessions.key, key), or(isNull(chatSessions.busyUntil), lt(chatSessions.busyUntil, new Date()))))
      .returning({ leadId: chatSessions.leadId, state: chatSessions.state });
    if (got) return got;
    const [there] = await d().select({ key: chatSessions.key }).from(chatSessions).where(eq(chatSessions.key, key));
    return there ? "busy" : null;
  },
  async open(key, leadId, state) {
    const made = await d().insert(chatSessions).values({ key, leadId, state, busyUntil: new Date(Date.now() + BUSY_MS) }).onConflictDoNothing().returning({ key: chatSessions.key });
    return made.length === 1;
  },
  async put(key, state) {
    await d().update(chatSessions).set({ state, busyUntil: null }).where(eq(chatSessions.key, key));
  },
  async states(leadId) {
    return (await d().select({ state: chatSessions.state }).from(chatSessions).where(eq(chatSessions.leadId, leadId)).orderBy(asc(chatSessions.createdAt))).map((r) => r.state);
  },
  async erase(leadId) {
    await d().delete(chatSessions).where(eq(chatSessions.leadId, leadId));
  },
});

export const chats = (): Chats => (usingDatabase() ? dbChats(() => db()) : memoryChats);
