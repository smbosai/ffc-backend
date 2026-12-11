// Firm alerts and the escalation ladder (DB step). Nothing here is about the person who asked for help: ids and times
// only, and the message is written when it is sent. The migration is generated when the slice is merged, never before.
import { index, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { Prefs } from "@/lib/alerts/prefs";
import { attorneys, leads, referrals } from "./app-schema";

const at = (name: string) => timestamp(name, { withTimezone: true });

// Where one referral stands on the ladder. The timings are fixed when it is sent.
export const referralAlerts = pgTable(
  "referral_alerts",
  {
    referralId: uuid("referral_id").primaryKey().references(() => referrals.id),
    leadId: uuid("lead_id").notNull().references(() => leads.id),
    remindAt: at("remind_at").notNull(),
    staffAt: at("staff_at").notNull(),
    remindedAt: at("reminded_at"),
    staffAlertedAt: at("staff_alerted_at"),
  },
  (t) => [index("referral_alerts_lead_idx").on(t.leadId)],
);

// Written in the same transaction as the thing it announces; sent after it commits.
export const alertOutbox = pgTable(
  "alert_outbox",
  {
    referralId: uuid("referral_id").notNull().references(() => referrals.id),
    kind: text("kind").$type<"new" | "reminder" | "staff_alert">().notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
    claimedUntil: at("claimed_until"), // one sender at a time; a crashed one frees itself
    attempts: integer("attempts").notNull().default(0),
    sentTo: text("sent_to").array().notNull().default([]), // "memberId:channel", so a retry does not send twice
    doneAt: at("done_at"), // sent, or no longer worth sending
  },
  (t) => [primaryKey({ columns: [t.referralId, t.kind] }), index("alert_outbox_open_idx").on(t.doneAt)],
);

export const memberAlertPrefs = pgTable("member_alert_prefs", {
  memberId: text("member_id").primaryKey(),
  attorneyId: uuid("attorney_id").notNull().references(() => attorneys.id),
  prefs: jsonb("prefs").$type<Prefs>().notNull(),
});

// One-tap links already used. The link itself is signed, so nothing is stored when it is made.
export const usedAlertLinks = pgTable("used_alert_links", { mac: text("mac").primaryKey(), expiresAt: at("expires_at").notNull() });
