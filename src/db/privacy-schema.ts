// Privacy tables (DB step). The migration is generated when the slice is merged, never before.
import { index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { ChatState } from "@/lib/qualifier/chat";
import { leads } from "./app-schema";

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

// One web chat per website submission. `state` holds the redacted transcript, so a deletion request removes the row.
export const chatSessions = pgTable(
  "chat_sessions",
  {
    key: text("key").primaryKey(), // the submission's idempotency key
    leadId: uuid("lead_id").notNull().references(() => leads.id),
    state: jsonb("state").$type<ChatState>().notNull(),
    busyUntil: timestamp("busy_until", { withTimezone: true }), // one turn at a time; a crashed one frees itself
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("chat_sessions_lead_idx").on(t.leadId), index("chat_sessions_created_idx").on(t.createdAt)],
);
