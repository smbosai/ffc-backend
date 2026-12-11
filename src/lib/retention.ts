// The daily clean-up of rows that have served their purpose (database mode; ad click ids are purged by the store).
// Periods are short on purpose. [COUNSEL] to confirm the chat one. The audit log and consent records are never purged here.
import { lt } from "drizzle-orm";
import { chatSessions, intakeHits, rateLimit, session, verification } from "../db/schema";
import type { Db } from "./repo/firm";

export const CHAT_DAYS = 30;
const DAY = 86_400_000;

export async function purgeExpired(d: Db, now: number = Date.now()) {
  const dayAgo = new Date(now - DAY);
  const gone = async (rows: Promise<unknown[]>) => (await rows).length;
  return {
    chats: await gone(d.delete(chatSessions).where(lt(chatSessions.createdAt, new Date(now - CHAT_DAYS * DAY))).returning({ k: chatSessions.key })),
    // Rate-limit windows are minutes long. Better Auth's own table holds raw IP addresses.
    rateHits: await gone(d.delete(intakeHits).where(lt(intakeHits.windowStart, dayAgo)).returning({ k: intakeHits.key })),
    signInLimits: await gone(d.delete(rateLimit).where(lt(rateLimit.lastRequest, dayAgo.getTime())).returning({ k: rateLimit.id })),
    sessions: await gone(d.delete(session).where(lt(session.expiresAt, new Date(now))).returning({ k: session.id })),
    verifications: await gone(d.delete(verification).where(lt(verification.expiresAt, new Date(now))).returning({ k: verification.id })),
  };
}
