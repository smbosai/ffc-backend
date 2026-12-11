// The thread between FFC staff and a firm about one referral, the firm's private notes, and what each person has read
// (DB step). These hold lead data: a deletion request blanks them (store-db eraseLead). Migration generated at merge.
import { bigint, bigserial, index, integer, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { referrals } from "./app-schema";

const referralId = () => uuid("referral_id").notNull().references(() => referrals.id);
const at = () => timestamp("at", { withTimezone: true }).notNull().defaultNow();

export const firmMessages = pgTable(
  "firm_messages",
  {
    seq: bigserial("seq", { mode: "number" }).primaryKey(),
    referralId: referralId(),
    from: text("sender").$type<"ffc" | "firm" | "system">().notNull(),
    author: text("author").notNull(),
    body: text("body").notNull(),
    at: at(),
  },
  (t) => [index("firm_messages_referral_idx").on(t.referralId, t.seq)],
);

export const firmNotes = pgTable(
  "firm_notes",
  { id: bigserial("id", { mode: "number" }).primaryKey(), referralId: referralId(), memberId: text("member_id").notNull(), body: text("body").notNull(), at: at() },
  (t) => [index("firm_notes_referral_idx").on(t.referralId)],
);

export const messageReads = pgTable(
  "message_reads",
  { reader: text("reader").notNull(), referralId: referralId(), seq: bigint("seq", { mode: "number" }).notNull() },
  (t) => [primaryKey({ columns: [t.reader, t.referralId] })],
);

/** Reminders already posted for an acknowledged referral, and when staff last asked for an update. */
export const referralFollowups = pgTable("referral_followups", {
  referralId: uuid("referral_id").primaryKey().references(() => referrals.id),
  step: integer("step").notNull().default(0),
  nudgedAt: timestamp("nudged_at", { withTimezone: true }),
});
