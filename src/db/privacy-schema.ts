// Privacy tables (DB step). The migration is generated when the slice is merged, never before.
import { pgTable, text, timestamp } from "drizzle-orm/pg-core";

// Do-not-contact by number. Only a keyed hash of the number is stored (../lib/consent-proof, dncHash), so it survives a
// deletion request. One row per number: where it stands now. The history is in audit_events.
export const doNotContact = pgTable("do_not_contact", {
  numberHash: text("number_hash").primaryKey(),
  stoppedAt: timestamp("stopped_at", { withTimezone: true }).notNull().defaultNow(),
  stoppedBy: text("stopped_by").notNull(),
  liftedAt: timestamp("lifted_at", { withTimezone: true }),
  liftedBy: text("lifted_by").notNull().default(""),
  liftedHow: text("lifted_how").notNull().default(""),
});
