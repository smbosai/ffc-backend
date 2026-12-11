// What the router did with a lead (queue, holds, warm calls) and each firm's place in the rotation. Ids, codes and
// times only: no personal details.
import { sql } from "drizzle-orm";
import { check, doublePrecision, index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { attorneys, leads } from "./app-schema";

const at = (name: string) => timestamp(name, { withTimezone: true });

export const leadRouting = pgTable(
  "lead_routing",
  {
    leadId: uuid("lead_id").primaryKey().references(() => leads.id, { onDelete: "cascade" }),
    submittedAt: at("submitted_at").notNull().defaultNow(),
    qualifiedAt: at("qualified_at"),
    assignedAt: at("assigned_at"),
    acknowledgedAt: at("acknowledged_at"),
    outcome: text("outcome").notNull().default("error"),
    reasons: jsonb("reasons").$type<string[]>().notNull().default([]),
    attorneyId: uuid("attorney_id").references(() => attorneys.id),
    queue: text("queue").notNull().default(""), // "" = not waiting; "pending" = noted at intake, not processed yet
    reassigned: integer("reassigned").notNull().default(0),
    queuedAt: at("queued_at"),
    retryAt: at("retry_at"),
    retryTz: text("retry_tz"),
    warmCallAt: at("warm_call_at"),
    heldSince: at("held_since"),
  },
  (t) => [index("lead_routing_queue_idx").on(t.queue, t.leadId), index("lead_routing_recent_idx").on(t.submittedAt), check("lead_routing_reassigned", sql`${t.reassigned} >= 0`)],
);

export const firmTurns = pgTable("firm_turns", {
  attorneyId: uuid("attorney_id").primaryKey().references(() => attorneys.id),
  credit: doublePrecision("credit").notNull().default(0),
  turn: at("turn_at"), // when its turn was last taken
  lastAssignedAt: at("last_assigned_at"),
});
