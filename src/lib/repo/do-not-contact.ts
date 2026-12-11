// The by-number stop list. Every function takes the database or the transaction it should run in, so the check can sit
// inside the same transaction as a send.
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { auditEvents, doNotContact, leads } from "../../db/schema";
import { dncHash } from "../consent-proof";
import { STOP_ACTIONS } from "../dnc";
import type { Db } from "./firm";

export async function stopNumber(tx: Db, numberHash: string, by: string) {
  const now = new Date();
  await tx.insert(doNotContact).values({ numberHash, stoppedAt: now, stoppedBy: by })
    .onConflictDoUpdate({ target: doNotContact.numberHash, set: { stoppedAt: now, stoppedBy: by, liftedAt: null, liftedBy: "", liftedHow: "" } });
}

export async function liftStop(tx: Db, numberHash: string, by: string, how: string) {
  await tx.update(doNotContact).set({ liftedAt: new Date(), liftedBy: by, liftedHow: how })
    .where(and(eq(doNotContact.numberHash, numberHash), isNull(doNotContact.liftedAt)));
}

/** May this number be contacted or sent to a firm? Without the key we cannot know, so the answer is no. */
export async function numberStopped(tx: Db, phone: string): Promise<boolean> {
  if (!phone.replace(/\D/g, "")) return false; // an erased lead has no number; refer() refuses it on its own
  const hash = dncHash(phone);
  if (!hash) return true;
  const [row] = await tx.select({ liftedAt: doNotContact.liftedAt }).from(doNotContact).where(eq(doNotContact.numberHash, hash));
  return Boolean(row) && row.liftedAt === null;
}

/** Every number that stands as "stop" now: hash -> when it asked. */
export async function activeStops(tx: Db): Promise<Map<string, string>> {
  const rows = await tx.select().from(doNotContact).where(isNull(doNotContact.liftedAt));
  return new Map(rows.map((r) => [r.numberHash, r.stoppedAt.toISOString()]));
}

/**
 * One-off, at deploy: fills the list from stops recorded before it existed (audit events). Not SQL, because the hash
 * needs the server key. Only adds: a number already on the list, stopped or lifted, is left as it is. Safe to rerun.
 */
export async function backfillDnc(tx: Db): Promise<{ stopped: number; added: number; unreadable: number }> {
  if (!dncHash("5550000000")) throw new Error("FFC_IP_HASH_SALT is not set: nothing was written");
  const events = await tx.select({ e: auditEvents, phone: leads.phone }).from(auditEvents).leftJoin(leads, eq(leads.id, auditEvents.leadId))
    .where(inArray(auditEvents.action, [...STOP_ACTIONS])).orderBy(asc(auditEvents.at));
  const stands = new Map<string, { stoppedAt: Date; stoppedBy: string }>(); // hash -> the latest stop, unless lifted since
  let unreadable = 0;
  for (const { e, phone } of events) {
    const hash = (e.detail as Record<string, string>).phone || dncHash(phone ?? "");
    if (!hash) unreadable++; // an erased lead's own event; its dnc.hashed event carries the number
    else if (e.action === "dnc.cleared") stands.delete(hash);
    else stands.set(hash, { stoppedAt: e.at, stoppedBy: e.actor });
  }
  let added = 0;
  for (const [numberHash, s] of stands) added += (await tx.insert(doNotContact).values({ numberHash, ...s }).onConflictDoNothing().returning({ h: doNotContact.numberHash })).length;
  return { stopped: stands.size, added, unreadable };
}
