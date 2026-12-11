// Pure helpers about charge rows, shared by sample data and the database (which must not load the store).
import { createHash } from "node:crypto";

/** The only name for a lead on money screens and invoices: tells nothing about the person. */
export const leadRef = (referralId: string) => `R-${createHash("sha256").update(referralId).digest("hex").slice(0, 8).toUpperCase()}`;

/** What a referral shows: owed, under dispute, still open, or nothing to bill. `mine` = that referral's rows. */
export function statusOf(mine: { status: string; amountCents: number }[], final: boolean): "accrued" | "disputed" | "pending_outcome" | "not_billable" {
  if (mine.some((c) => c.status === "disputed")) return "disputed";
  if (mine.filter((c) => c.status === "accrued").reduce((n, c) => n + c.amountCents, 0) > 0) return "accrued";
  return mine.length || final ? "not_billable" : "pending_outcome";
}
