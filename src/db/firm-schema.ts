// Firm-side tables (DB step). Every row belongs to one firm: read and write them only through src/lib/repo, which
// requires the firm's id. The migration is generated when the slice is merged, never before.
import { sql } from "drizzle-orm";
import { check, date, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { CoverageRequest, Profile } from "@/lib/practice/onboarding";
import type { Pause } from "@/lib/receiving";
import type { Schedule } from "@/lib/routing/schedule";
import { attorneys } from "./app-schema";

const firmId = () => uuid("attorney_id").notNull().references(() => attorneys.id);

// A bar license per state, as an admin checked it. A state with no row, a revoked row or a passed date gets no leads.
export const firmLicenses = pgTable(
  "firm_licenses",
  {
    attorneyId: firmId(),
    state: text("state").notNull(),
    holder: text("holder").notNull(),
    number: text("number").notNull(),
    verifiedOn: date("verified_on").notNull(),
    via: text("via").notNull(),
    verifiedBy: text("verified_by").notNull(),
    reverifyBy: date("reverify_by"),
    revokedReason: text("revoked_reason"),
    revokedNote: text("revoked_note").notNull().default(""),
    revokedBy: text("revoked_by").notNull().default(""),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.attorneyId, t.state] }),
    check("firm_licenses_state", sql`${t.state} in ('FL','GA','NC','TN','SC','AL','MS','LA')`),
    check("firm_licenses_reason", sql`${t.revokedReason} in ('lapsed','suspended','disbarred','other')`),
    check("firm_licenses_revoked", sql`(${t.revokedReason} is null) = (${t.revokedAt} is null)`),
  ],
);

// Receiving ON/OFF, hours and caps. No row = receiving, open 24/7, the default capacity.
export const firmSettings = pgTable(
  "firm_settings",
  {
    attorneyId: firmId().primaryKey(),
    pause: jsonb("pause").$type<Pause>(),
    schedule: jsonb("schedule").$type<Schedule>(),
    capacity: integer("capacity"),
  },
  (t) => [check("firm_settings_capacity", sql`${t.capacity} >= 0`)],
);

export const firmOnboarding = pgTable("firm_onboarding", {
  attorneyId: firmId().primaryKey(),
  invitedAt: timestamp("invited_at", { withTimezone: true }).notNull().defaultNow(),
  profileAt: timestamp("profile_at", { withTimezone: true }),
  request: jsonb("request").$type<CoverageRequest>(),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  changesNote: text("changes_note").notNull().default(""),
  profileChange: jsonb("profile_change").$type<Profile & { requestedAt: string }>(),
});
