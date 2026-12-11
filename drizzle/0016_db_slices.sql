CREATE TABLE "firm_licenses" (
	"attorney_id" uuid NOT NULL,
	"state" text NOT NULL,
	"holder" text NOT NULL,
	"number" text NOT NULL,
	"verified_on" date NOT NULL,
	"via" text NOT NULL,
	"verified_by" text NOT NULL,
	"reverify_by" date,
	"revoked_reason" text,
	"revoked_note" text DEFAULT '' NOT NULL,
	"revoked_by" text DEFAULT '' NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "firm_licenses_attorney_id_state_pk" PRIMARY KEY("attorney_id","state"),
	CONSTRAINT "firm_licenses_state" CHECK ("firm_licenses"."state" in ('FL','GA','NC','TN','SC','AL','MS','LA')),
	CONSTRAINT "firm_licenses_reason" CHECK ("firm_licenses"."revoked_reason" in ('lapsed','suspended','disbarred','other')),
	CONSTRAINT "firm_licenses_revoked" CHECK (("firm_licenses"."revoked_reason" is null) = ("firm_licenses"."revoked_at" is null))
);
--> statement-breakpoint
CREATE TABLE "firm_onboarding" (
	"attorney_id" uuid PRIMARY KEY NOT NULL,
	"invited_at" timestamp with time zone DEFAULT now() NOT NULL,
	"profile_at" timestamp with time zone,
	"request" jsonb,
	"approved_at" timestamp with time zone,
	"changes_note" text DEFAULT '' NOT NULL,
	"profile_change" jsonb
);
--> statement-breakpoint
CREATE TABLE "firm_settings" (
	"attorney_id" uuid PRIMARY KEY NOT NULL,
	"pause" jsonb,
	"schedule" jsonb,
	"capacity" integer,
	CONSTRAINT "firm_settings_capacity" CHECK ("firm_settings"."capacity" >= 0)
);
--> statement-breakpoint
CREATE TABLE "chat_sessions" (
	"key" text PRIMARY KEY NOT NULL,
	"lead_id" uuid NOT NULL,
	"state" jsonb NOT NULL,
	"busy_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "do_not_contact" (
	"number_hash" text PRIMARY KEY NOT NULL,
	"stopped_at" timestamp with time zone DEFAULT now() NOT NULL,
	"stopped_by" text NOT NULL,
	"lifted_at" timestamp with time zone,
	"lifted_by" text DEFAULT '' NOT NULL,
	"lifted_how" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "firm_licenses" ADD CONSTRAINT "firm_licenses_attorney_id_attorneys_id_fk" FOREIGN KEY ("attorney_id") REFERENCES "public"."attorneys"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_onboarding" ADD CONSTRAINT "firm_onboarding_attorney_id_attorneys_id_fk" FOREIGN KEY ("attorney_id") REFERENCES "public"."attorneys"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_settings" ADD CONSTRAINT "firm_settings_attorney_id_attorneys_id_fk" FOREIGN KEY ("attorney_id") REFERENCES "public"."attorneys"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_sessions" ADD CONSTRAINT "chat_sessions_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_sessions_lead_idx" ON "chat_sessions" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "chat_sessions_created_idx" ON "chat_sessions" USING btree ("created_at");