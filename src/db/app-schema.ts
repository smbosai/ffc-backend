import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, jsonb, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";
import type { ClickIds } from "@/lib/click-ids";
import { STATUSES, type Erasure, type SealedProof } from "@/lib/types";

export const leadStatus = pgEnum("lead_status", STATUSES);

export const leads = pgTable(
  "leads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    status: leadStatus("status").notNull().default("new"),
    // PII
    name: text("name").notNull(),
    phone: text("phone").notNull(),
    email: text("email").notNull().default(""),
    bestTime: text("best_time").notNull().default(""),
    language: text("language").notNull().default("en"),
    // accident
    accidentType: text("accident_type").notNull().default(""),
    state: text("state").notNull().default(""),
    city: text("city").notNull().default(""),
    accidentDate: date("accident_date"),
    where: text("where_text").notNull().default(""),
    description: text("description").notNull().default(""),
    injured: text("injured").notNull().default(""),
    treatment: text("treatment").notNull().default(""),
    fault: text("fault").notNull().default(""),
    represented: text("represented").notNull().default(""),
    policeReport: text("police_report").notNull().default(""),
    accidentWhen: text("accident_when").notNull().default(""),
    otherPartyType: text("other_party_type").notNull().default(""),
    otherPartyCompany: text("other_party_company").notNull().default(""),
    spamSuspect: text("spam_suspect").notNull().default(""),
    qualifiedAt: timestamp("qualified_at", { withTimezone: true }),
    qualifiedBy: text("qualified_by").notNull().default(""),
    // consent (TCPA): exact text + time + page
    consentGiven: boolean("consent_given").notNull(),
    consentVersion: text("consent_version").notNull().default(""),
    consentText: text("consent_text").notNull(),
    consentIp: text("consent_ip").notNull().default(""),
    consentUserAgent: text("consent_user_agent").notNull().default(""),
    consentAt: timestamp("consent_at", { withTimezone: true }).notNull(),
    consentSourceUrl: text("consent_source_url").notNull().default(""),
    consentProofs: jsonb("consent_proofs").$type<SealedProof[]>().notNull().default([]), // sealed records, see lib/consent-proof.ts
    clickIds: jsonb("click_ids").$type<ClickIds>(), // ad click ids; removed after 90 days (lib/click-ids.ts)
    erasure: jsonb("erasure").$type<Erasure>(), // set when personal details were erased on request
    // source
    sourceUrl: text("source_url").notNull().default(""),
    sourceChannel: text("source_channel").notNull().default("website"),
    sourcePractice: text("source_practice").notNull().default(""),
    intakeKey: text("intake_key").unique(), // Idempotency-Key from the website: a retried submission returns the same lead
    utm: jsonb("utm").$type<Record<string, string>>().notNull().default({}),
    // One case per person: every lead of a case points at its first one (null = it is the first, or alone).
    duplicateOf: uuid("duplicate_of").references((): AnyPgColumn => leads.id),
    relatedTo: uuid("related_to").references((): AnyPgColumn => leads.id), // same phone or email, another name
    caseCheckedAt: timestamp("case_checked_at", { withTimezone: true }), // null = not yet looked up: cannot be sent
  },
  (t) => [
    index("leads_status_idx").on(t.status), index("leads_state_idx").on(t.state), index("leads_created_idx").on(t.createdAt),
    index("leads_duplicate_idx").on(t.duplicateOf), index("leads_related_idx").on(t.relatedTo),
    // The same person is found by the last ten digits of the number, or the email.
    index("leads_phone_digits_idx").on(sql`(right(regexp_replace(${t.phone}, '\\D', '', 'g'), 10))`),
    index("leads_email_idx").on(sql`(lower(trim(${t.email})))`),
    check("leads_duplicate_self", sql`${t.duplicateOf} <> ${t.id}`),
    check("leads_related_self", sql`${t.relatedTo} <> ${t.id}`),
  ],
);

export const notes = pgTable("lead_notes", {
  id: uuid("id").primaryKey().defaultRandom(),
  leadId: uuid("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  author: text("author").notNull(),
  body: text("body").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// Append-only. detail holds field names / status values, never PII values.
export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id").references(() => leads.id), // null for list-level events (lead.listed)
    actor: text("actor").notNull(),
    action: text("action").notNull(),
    detail: jsonb("detail").$type<Record<string, string>>().notNull().default({}),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  // The second index serves the admin Activity view of one firm.
  (t) => [index("audit_lead_idx").on(t.leadId), index("audit_action_idx").on(t.action), index("audit_firm_idx").on(sql`(${t.detail}->>'attorneyId')`)],
);

// Fixed-window counters for intake rate limiting (serverless-safe: state lives in Postgres).
export const intakeHits = pgTable("intake_hits", {
  key: text("key").primaryKey(),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
  count: integer("count").notNull(),
});

// Health checks: heartbeats, alert settings and recent alerts. No personal data.
export const opsState = pgTable("ops_state", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// Attorney clients we refer leads to. Matching uses states (required), cities / accident types (empty = all), languages.
export const attorneys = pgTable("attorneys", {
  id: uuid("id").primaryKey().defaultRandom(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  firm: text("firm").notNull(),
  contactName: text("contact_name").notNull().default(""),
  phone: text("phone").notNull().default(""),
  email: text("email").notNull().default(""),
  states: text("states").array().notNull(),
  cities: text("cities").array().notNull().default([]),
  accidentTypes: text("accident_types").array().notNull().default([]),
  languages: text("languages").array().notNull(),
  active: boolean("active").notNull().default(true),
  notes: text("notes").notNull().default(""),
});

// "Sent to attorney" record: when, by whom, how, and exactly what was shared (snapshot of the values).
export const aiSuggestions = pgTable(
  "ai_suggestions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id").notNull().references(() => leads.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    source: text("source").notNull(),
    fields: jsonb("fields").$type<Record<string, string>>().notNull(),
    unmapped: jsonb("unmapped").$type<Record<string, string>>().notNull(),
    transcript: jsonb("transcript").$type<{ role: "ai" | "lead"; template?: string; text: string }[]>().notNull(),
    status: text("status").notNull().default("pending"),
    reviewedBy: text("reviewed_by").notNull().default(""),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  },
  (t) => [index("ai_suggestions_lead_idx").on(t.leadId)],
);

export const referrals = pgTable(
  "referrals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id").notNull().references(() => leads.id),
    attorneyId: uuid("attorney_id").notNull().references(() => attorneys.id),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
    sentBy: text("sent_by").notNull(),
    method: text("method").notNull().default("manual"),
    sharedFields: text("shared_fields").array().notNull(),
    snapshot: jsonb("snapshot").$type<Record<string, string>>().notNull(),
    outcome: text("outcome").notNull().default("pending"),
    outcomeAt: timestamp("outcome_at", { withTimezone: true }),
    note: text("note").notNull().default(""),
    // What the referral has been through. revoked_at set = the firm lost access for good.
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
    acknowledgedBy: text("acknowledged_by").notNull().default(""),
    confirmedBy: text("confirmed_by").notNull().default(""), // staff recorded it: phone | email
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedReason: text("revoked_reason").notNull().default(""), // a code, never free text
    excused: boolean("excused").notNull().default(false), // we took it back, not the firm's miss
    pausedBy: text("paused_by"), // taken back because the firm was paused, and by whom
    autoReassign: boolean("auto_reassign").notNull().default(false),
    windowMs: integer("window_ms"),
    termsVersion: integer("terms_version"), // the price in force and accepted when it was sent
  },
  (t) => [
    index("referrals_lead_idx").on(t.leadId), index("referrals_attorney_idx").on(t.attorneyId),
    // One live referral per lead and firm, whatever two requests at once manage to read.
    uniqueIndex("referrals_one_live").on(t.leadId, t.attorneyId).where(sql`${t.revokedAt} is null and ${t.outcome} not in ('declined','expired','withdrawn')`),
    check("referrals_paused_by", sql`${t.pausedBy} in ('ffc','firm')`),
  ],
);
