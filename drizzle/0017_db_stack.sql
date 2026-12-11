CREATE TABLE "firm_terms" (
	"attorney_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"effective_on" date NOT NULL,
	"fields" jsonb NOT NULL,
	"always_credited" text[] NOT NULL,
	"rendered_text" text NOT NULL,
	"text_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL,
	CONSTRAINT "firm_terms_attorney_id_version_pk" PRIMARY KEY("attorney_id","version")
);
--> statement-breakpoint
CREATE TABLE "terms_acceptances" (
	"attorney_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"member_id" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip" text NOT NULL,
	"user_agent" text NOT NULL,
	"text_hash" text NOT NULL,
	CONSTRAINT "terms_acceptances_attorney_id_version_pk" PRIMARY KEY("attorney_id","version")
);
--> statement-breakpoint
ALTER TABLE "user" ALTER COLUMN "role" SET DEFAULT 'none';--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "duplicate_of" uuid;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "related_to" uuid;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "case_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "referrals" ADD COLUMN "acknowledged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "referrals" ADD COLUMN "acknowledged_by" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "referrals" ADD COLUMN "confirmed_by" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "referrals" ADD COLUMN "revoked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "referrals" ADD COLUMN "revoked_reason" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "referrals" ADD COLUMN "excused" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "referrals" ADD COLUMN "paused_by" text;--> statement-breakpoint
ALTER TABLE "referrals" ADD COLUMN "auto_reassign" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "referrals" ADD COLUMN "window_ms" integer;--> statement-breakpoint
ALTER TABLE "referrals" ADD COLUMN "terms_version" integer;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "firm_id" uuid;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "firm_role" text;--> statement-breakpoint
ALTER TABLE "firm_terms" ADD CONSTRAINT "firm_terms_attorney_id_attorneys_id_fk" FOREIGN KEY ("attorney_id") REFERENCES "public"."attorneys"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "terms_acceptances" ADD CONSTRAINT "terms_acceptances_attorney_id_version_firm_terms_attorney_id_version_fk" FOREIGN KEY ("attorney_id","version") REFERENCES "public"."firm_terms"("attorney_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_duplicate_of_leads_id_fk" FOREIGN KEY ("duplicate_of") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_related_to_leads_id_fk" FOREIGN KEY ("related_to") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_firm_id_attorneys_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."attorneys"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "leads_duplicate_idx" ON "leads" USING btree ("duplicate_of");--> statement-breakpoint
CREATE INDEX "leads_related_idx" ON "leads" USING btree ("related_to");--> statement-breakpoint
CREATE INDEX "leads_phone_digits_idx" ON "leads" USING btree ((right(regexp_replace("phone", '\D', '', 'g'), 10)));--> statement-breakpoint
CREATE INDEX "leads_email_idx" ON "leads" USING btree ((lower(trim("email"))));--> statement-breakpoint
CREATE UNIQUE INDEX "referrals_one_live" ON "referrals" USING btree ("lead_id","attorney_id") WHERE "referrals"."revoked_at" is null and "referrals"."outcome" not in ('declined','expired','withdrawn');--> statement-breakpoint
CREATE INDEX "user_firm_idx" ON "user" USING btree ("firm_id");--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_duplicate_self" CHECK ("leads"."duplicate_of" <> "leads"."id");--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_related_self" CHECK ("leads"."related_to" <> "leads"."id");--> statement-breakpoint
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_paused_by" CHECK ("referrals"."paused_by" in ('ffc','firm'));--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_firm" CHECK (("user"."role" = 'firm') = ("user"."firm_id" is not null) and ("user"."role" = 'firm') = ("user"."firm_role" is not null));--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_firm_role" CHECK ("user"."firm_role" in ('owner','staff'));