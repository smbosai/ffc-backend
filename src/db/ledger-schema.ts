// One row per charge or credit, in whole cents, tied to a referral and the terms version it was sent under. A refund is
// a separate negative row. Amounts and what they are for never change, and rows are not deleted
// (drizzle/manual/ledger-guard.sql); only status, the dispute and the invoice that billed it do.
import { sql } from "drizzle-orm";
import { check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { CreditNote, Line } from "@/lib/billing/invoices";
import type { Dispute } from "@/lib/billing/ledger";
import { attorneys, leads, referrals } from "./app-schema";

export const charges = pgTable(
  "charges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    attorneyId: uuid("attorney_id").notNull().references(() => attorneys.id),
    referralId: uuid("referral_id").notNull().references(() => referrals.id),
    leadId: uuid("lead_id").notNull().references(() => leads.id),
    type: text("type").notNull(),
    adjusts: text("adjusts").notNull().default(""), // for an adjustment: the type of the charge it lowers
    amountCents: integer("amount_cents").notNull(),
    termsVersion: integer("terms_version").notNull(),
    status: text("status").notNull().default("accrued"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    policy: text("policy"), // a credit the pinned terms do not name
    dispute: jsonb("dispute").$type<Dispute>(),
    invoiceId: uuid("invoice_id"),
  },
  (t) => [
    uniqueIndex("charges_once").on(t.referralId, t.type, t.adjusts), // nothing is charged or credited twice
    index("charges_firm_idx").on(t.attorneyId, t.at),
    index("charges_lead_idx").on(t.leadId),
    check("charges_type", sql`${t.type} in ('lead_fee','signed_fee','credit','adjustment')`),
    check("charges_status", sql`${t.status} in ('accrued','disputed','void')`),
    check("charges_sign", sql`case when ${t.type} in ('lead_fee','signed_fee') then ${t.amountCents} > 0 else ${t.amountCents} < 0 end`),
  ],
);

// One invoice per firm per month. Once it has a number its lines never change (drizzle/manual/ledger-guard.sql).
export const invoices = pgTable(
  "invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    attorneyId: uuid("attorney_id").notNull().references(() => attorneys.id),
    firm: text("firm").notNull(),
    period: text("period").notNull(),
    number: text("number").notNull().default(""),
    status: text("status").notNull().default("draft"),
    lines: jsonb("lines").$type<Line[]>().notNull(),
    creditNotes: jsonb("credit_notes").$type<CreditNote[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    issuedAt: timestamp("issued_at", { withTimezone: true }),
    dueOn: text("due_on").notNull().default(""),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    voidReason: text("void_reason").notNull().default(""),
  },
  (t) => [
    uniqueIndex("invoices_one_per_month").on(t.attorneyId, t.period).where(sql`${t.status} <> 'void'`),
    uniqueIndex("invoices_number").on(t.number).where(sql`${t.number} <> ''`),
    check("invoices_status", sql`${t.status} in ('draft','issued','paid','void')`),
    check("invoices_numbered", sql`${t.status} not in ('issued','paid') or ${t.number} <> ''`),
  ],
);
