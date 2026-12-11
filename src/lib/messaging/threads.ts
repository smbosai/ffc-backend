// One message thread per referral, between FFC staff and that firm. Plain text only. SAMPLE MODE ONLY (in memory).
// Messages are lead data: the firm reaches them only through its own, still-live referral (see practice/store).
// [COUNSEL] retention period and what happens on a deletion request are not decided; nothing is deleted yet.
import type { Lead, Referral } from "../types";

export const MESSAGE_MAX = 2000;
export type From = "ffc" | "firm" | "system";
export interface Message { seq: number; referralId: string; from: From; author: string; body: string; at: string }

type Threads = { messages: Message[]; read: Map<string, number>; seq: number };
const g = globalThis as unknown as { __ffcThreads?: Threads };
const state = (): Threads => (g.__ffcThreads ??= { messages: [], read: new Map(), seq: 0 });

export function eraseThreads(referralIds: string[]) {
  for (const m of state().messages) if (referralIds.includes(m.referralId) && m.from !== "system") m.body = "[erased on request]";
}
export const thread = (referralId: string) => state().messages.filter((m) => m.referralId === referralId);
export function addMessage(r: Pick<Referral, "id">, from: From, author: string, body: string): Message {
  const m: Message = { seq: ++state().seq, referralId: r.id, from, author, body, at: new Date(Date.now()).toISOString() };
  state().messages.push(m);
  return m;
}

/** What this reader has not seen: staff count the firm's messages; a firm member counts FFC's and the reminders. */
export function unread(userId: string, referralId: string, side: "staff" | "firm"): number {
  const seen = state().read.get(`${userId}|${referralId}`) ?? 0;
  return thread(referralId).filter((m) => m.seq > seen && (side === "staff" ? m.from === "firm" : m.from !== "firm")).length;
}
export const markRead = (userId: string, referralId: string) => { state().read.set(`${userId}|${referralId}`, state().seq); };

/** A safety net, not the control: stops the person's own phone or email being pasted into a message or dispute note. */
export function containsContact(text: string, lead: Pick<Lead, "phone" | "email">): boolean {
  const digits = lead.phone.replace(/\D/g, "").slice(-7);
  if (digits.length === 7 && text.replace(/(?<=\d)[\s().+-]+(?=\d)/g, "").includes(digits)) return true;
  return Boolean(lead.email) && text.toLowerCase().includes(lead.email.toLowerCase());
}
