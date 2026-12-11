// What a firm pays, and its owner's acceptance. Both are INSERT-ONLY (drizzle/manual/insert-only.sql): a version is
// never edited, a new one supersedes it, and what was accepted stays readable word for word.
import { date, foreignKey, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { TermsInput } from "@/lib/billing/terms";
import { attorneys } from "./app-schema";

export const firmTerms = pgTable(
  "firm_terms",
  {
    attorneyId: uuid("attorney_id").notNull().references(() => attorneys.id),
    version: integer("version").notNull(),
    effectiveOn: date("effective_on").notNull(),
    fields: jsonb("fields").$type<TermsInput>().notNull(),
    alwaysCredited: text("always_credited").array().notNull(),
    renderedText: text("rendered_text").notNull(), // the words the owner is shown
    textHash: text("text_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: text("created_by").notNull(),
  },
  (t) => [primaryKey({ columns: [t.attorneyId, t.version] })],
);

export const termsAcceptances = pgTable(
  "terms_acceptances",
  {
    attorneyId: uuid("attorney_id").notNull(),
    version: integer("version").notNull(),
    memberId: text("member_id").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    ip: text("ip").notNull(),
    userAgent: text("user_agent").notNull(),
    textHash: text("text_hash").notNull(),
  },
  (t) => [primaryKey({ columns: [t.attorneyId, t.version] }), foreignKey({ columns: [t.attorneyId, t.version], foreignColumns: [firmTerms.attorneyId, firmTerms.version] })],
);
