// Mirrors Better Auth 1.7.30 core schema, read from node_modules/@better-auth/core/dist/db/get-tables.mjs
// and schema/{user,session,account,verification}.mjs. The bearer plugin adds no tables.
// twoFactor plugin: dist/plugins/two-factor/schema.mjs (one table and user.twoFactorEnabled).
// Docs: https://www.better-auth.com/docs/concepts/database
import { sql } from "drizzle-orm";
import { bigint, boolean, check, index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { attorneys } from "./app-schema";

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  active: boolean("active").notNull().default(true), // false = deactivated: cannot sign in, kept for audit
  mustChangePassword: boolean("must_change_password").notNull().default(false), // true after a one-time password is issued
  twoFactorEnabled: boolean("two_factor_enabled").notNull().default(false),
  // "admin" | "agent" = FFC staff; "firm" = an outside firm's person; "none" = no access (the default, so an account
  // is never staff by accident). Additional field, not settable by clients.
  role: text("role").notNull().default("none"),
  firmId: uuid("firm_id").references(() => attorneys.id), // set exactly when role is "firm"
  firmRole: text("firm_role"), // "owner" | "staff", set exactly when role is "firm"
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [
  check("user_firm", sql`(${t.role} = 'firm') = (${t.firmId} is not null) and (${t.role} = 'firm') = (${t.firmRole} is not null)`),
  check("user_firm_role", sql`${t.firmRole} in ('owner','staff')`),
  index("user_firm_idx").on(t.firmId),
]);

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at").notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
}, (t) => [index("session_user_idx").on(t.userId)]);

export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at"),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [index("account_user_idx").on(t.userId)]);

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [index("verification_identifier_idx").on(t.identifier)]);

// Better Auth rate-limit storage (rateLimit.storage = "database"): per-instance memory is useless on serverless.
export const rateLimit = pgTable("rate_limit", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

export const twoFactor = pgTable("two_factor", {
  id: text("id").primaryKey(),
  secret: text("secret").notNull(), // encrypted by Better Auth
  backupCodes: text("backup_codes").notNull(), // encrypted by Better Auth
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  verified: boolean("verified").default(true),
  failedVerificationCount: integer("failed_verification_count").default(0),
  lockedUntil: timestamp("locked_until"),
}, (t) => [index("two_factor_secret_idx").on(t.secret), index("two_factor_user_idx").on(t.userId)]);
