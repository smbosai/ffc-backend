// Do-not-contact, by number. A person who asked us to stop and later sends a NEW request is saved and held, not
// silently blocked: staff see it and may lift the stop, citing the new consent. Shared by both stores.
import type { Lead } from "./types";

export const STOP_ACTIONS = ["sms.opt_out", "dnc.hashed", "dnc.cleared"] as const;
/** One of those audit events, with the number of the lead it was recorded on ("" once erased) and its hash, if any. */
export interface StopEvent { action: string; at: string; leadId: string; number: string; hash: string }

/** When the number now stands as "stop", the date of the latest request; else null. Events oldest first. */
export function stoppedAt(events: StopEvent[], number: string, hash: string): string | null {
  let at: string | null = null;
  for (const e of events) {
    if (!((number && e.number === number) || (hash && e.hash === hash))) continue;
    at = e.action === "dnc.cleared" ? null : e.at;
  }
  return at;
}

/** A request that arrived after the stop. Never one that carried its own stop, or possible spam. Who may lift it
 *  depends on whether it has the person's own consent (see the dnc route). */
export const isNewAfterStop = (l: Lead, stop: string, events: StopEvent[]) =>
  !l.spamSuspect && !l.erasure && l.createdAt >= stop && !events.some((e) => e.leadId === l.id && e.action !== "dnc.cleared");
