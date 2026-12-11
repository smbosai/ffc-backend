// The daily clean-up of rows that have served their purpose (database mode; ad click ids are purged by the store).
// Periods are short on purpose. [COUNSEL] to confirm the chat one. Only transcripts go: the answers taken from a chat and
// the consent records live with the lead, and the audit log is never purged.
import { and, eq, lt, ne, or, sql } from "drizzle-orm";
import { aiSuggestions, chatSessions, intakeHits, rateLimit, session, verification } from "../db/schema";
import { phoneCalls } from "../db/phone-schema";
import { callCutoffs } from "./calls";
import { CHAT_ACTOR } from "./qualifier/chat-session";
import { purgeUsedLinks } from "./repo/alerts";
import type { Db } from "./repo/firm";

/** FFC_CHAT_RETENTION_DAYS, a whole number of days from 1 to 365; anything else means 30. */
export const chatDays = () => { const v = Number(process.env.FFC_CHAT_RETENTION_DAYS); return Number.isInteger(v) && v >= 1 && v <= 365 ? v : 30; };
const DAY = 86_400_000;

export async function purgeExpired(d: Db, now: number = Date.now()) {
  const dayAgo = new Date(now - DAY), chatCutoff = new Date(now - chatDays() * DAY);
  const gone = async (rows: Promise<unknown[]>) => (await rows).length;
  const calls = callCutoffs(now);
  return {
    // The phone console: old records go; before that, the caller's number and what was typed about them.
    phoneCalls: await gone(d.delete(phoneCalls).where(lt(phoneCalls.startedAt, calls.gone)).returning({ k: phoneCalls.id })),
    phoneNumbers: await gone(d.update(phoneCalls).set({ fromNumber: "", notes: "" })
      .where(and(lt(phoneCalls.startedAt, calls.unnamed), or(ne(phoneCalls.fromNumber, ""), ne(phoneCalls.notes, "")))).returning({ k: phoneCalls.id })),
    chats: await gone(d.delete(chatSessions).where(lt(chatSessions.createdAt, chatCutoff)).returning({ k: chatSessions.key })),
    // The copy a chat attaches to a staff review item.
    chatCopies: await gone(d.update(aiSuggestions).set({ transcript: [] })
      .where(and(eq(aiSuggestions.source, CHAT_ACTOR), lt(aiSuggestions.createdAt, chatCutoff), sql`jsonb_array_length(${aiSuggestions.transcript}) > 0`)).returning({ k: aiSuggestions.id })),
    // Rate-limit windows are minutes long. Better Auth's own table holds raw IP addresses.
    rateHits: await gone(d.delete(intakeHits).where(lt(intakeHits.windowStart, dayAgo)).returning({ k: intakeHits.key })),
    signInLimits: await gone(d.delete(rateLimit).where(lt(rateLimit.lastRequest, dayAgo.getTime())).returning({ k: rateLimit.id })),
    sessions: await gone(d.delete(session).where(lt(session.expiresAt, new Date(now))).returning({ k: session.id })),
    alertLinks: await purgeUsedLinks(d, now),
    verifications: await gone(d.delete(verification).where(lt(verification.expiresAt, new Date(now))).returning({ k: verification.id })),
  };
}
