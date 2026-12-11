// Staff presence and phone calls (DB step). `fromNumber` and `notes` are personal data: a deletion request blanks them.
// Never log them. The daily clean-up blanks them after 90 days and removes the row after 25 months (callCutoffs, [COUNSEL]).
import { sql } from "drizzle-orm";
import { boolean, index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { CallState, Disposition, Presence } from "@/lib/phone/types";

export const agentPresence = pgTable("agent_presence", { agentId: text("agent_id").primaryKey(), presence: text("presence").$type<Presence>().notNull() });

export const phoneCalls = pgTable(
  "phone_calls",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    fromNumber: text("from_number").notNull(),
    lang: text("lang").$type<"en" | "es">().notNull(),
    state: text("state").$type<CallState>().notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    agentId: text("agent_id").notNull().default(""),
    agentName: text("agent_name").notNull().default(""),
    declinedBy: jsonb("declined_by").$type<string[]>().notNull().default([]),
    muted: boolean("muted").notNull().default(false),
    held: boolean("held").notNull().default(false),
    transferredTo: text("transferred_to").notNull().default(""),
    disposition: text("disposition").$type<Disposition>().notNull().default(""),
    notes: text("notes").notNull().default(""),
    leadId: text("lead_id").notNull().default(""),
  },
  (t) => [
    // One open call per person, whatever two requests try at once.
    uniqueIndex("phone_calls_one_open").on(t.agentId).where(sql`${t.state} = 'active' or (${t.state} = 'ended' and ${t.disposition} = '')`),
    index("phone_calls_started_idx").on(t.startedAt),
  ],
);
