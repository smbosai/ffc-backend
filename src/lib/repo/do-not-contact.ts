// The by-number stop list. Every function takes the database or the transaction it should run in, so the check can sit
// inside the same transaction as a send.
import { and, eq, isNull } from "drizzle-orm";
import { doNotContact } from "../../db/schema";
import { dncHash } from "../consent-proof";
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
