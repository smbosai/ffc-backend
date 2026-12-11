// Calls, ad spend and conversion settings (DB step). The migration is generated when the slice is merged, never before.
import { sql } from "drizzle-orm";
import { bigint, boolean, check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

const CHANNELS = sql.raw(`('lsa','google_ads','meta','organic','gbp','other')`);

// One row per tracked call; id is the provider's, so a repeated webhook adds nothing. No full number is stored.
export const calls = pgTable(
  "calls",
  {
    id: text("id").primaryKey(),
    at: timestamp("at", { withTimezone: true }).notNull(),
    channel: text("channel").notNull(),
    trackingNumber: text("tracking_number").notNull().default(""),
    campaign: text("campaign").notNull().default(""),
    answered: boolean("answered").notNull().default(false),
    seconds: integer("seconds").notNull().default(0),
    callerHash: text("caller_hash").notNull().default(""), // keyed; cleared after 90 days and on deletion requests
    last4: text("last4").notNull().default(""),
  },
  (t) => [index("calls_caller_idx").on(t.callerHash).where(sql`${t.callerHash} <> ''`), index("calls_at_idx").on(t.at), check("calls_channel", sql`${t.channel} in ${CHANNELS}`)],
);

export const trackingNumbers = pgTable("tracking_numbers", {
  number: text("number").primaryKey(),
  channel: text("channel").notNull(),
}, (t) => [check("tracking_numbers_channel", sql`${t.channel} in ${CHANNELS}`)]);

export const adSpend = pgTable(
  "ad_spend",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    month: text("month").notNull(),
    channel: text("channel").notNull(),
    campaign: text("campaign").notNull().default(""),
    campaignKey: text("campaign_key").notNull().default(""), // lower case: the same campaign is never counted twice
    cents: bigint("cents", { mode: "number" }).notNull(),
  },
  (t) => [uniqueIndex("ad_spend_one").on(t.month, t.channel, t.campaignKey), check("ad_spend_channel", sql`${t.channel} in ('google_ads','meta','lsa','other')`), check("ad_spend_positive", sql`${t.cents} > 0`)],
);

export const conversionSettings = pgTable("conversion_settings", {
  event: text("event").primaryKey(),
  name: text("name").notNull().unique(),
  value: text("value").notNull().default(""),
});
