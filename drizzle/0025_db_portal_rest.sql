CREATE TABLE "alert_outbox" (
	"referral_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"claimed_until" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"sent_to" text[] DEFAULT '{}' NOT NULL,
	"done_at" timestamp with time zone,
	CONSTRAINT "alert_outbox_referral_id_kind_pk" PRIMARY KEY("referral_id","kind")
);
--> statement-breakpoint
CREATE TABLE "member_alert_prefs" (
	"member_id" text PRIMARY KEY NOT NULL,
	"attorney_id" uuid NOT NULL,
	"prefs" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "referral_alerts" (
	"referral_id" uuid PRIMARY KEY NOT NULL,
	"lead_id" uuid NOT NULL,
	"remind_at" timestamp with time zone NOT NULL,
	"staff_at" timestamp with time zone NOT NULL,
	"reminded_at" timestamp with time zone,
	"staff_alerted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "used_alert_links" (
	"mac" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "firm_messages" (
	"seq" bigserial PRIMARY KEY NOT NULL,
	"referral_id" uuid NOT NULL,
	"sender" text NOT NULL,
	"author" text NOT NULL,
	"body" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "firm_notes" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"referral_id" uuid NOT NULL,
	"member_id" text NOT NULL,
	"body" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "message_reads" (
	"reader" text NOT NULL,
	"referral_id" uuid NOT NULL,
	"seq" bigint NOT NULL,
	CONSTRAINT "message_reads_reader_referral_id_pk" PRIMARY KEY("reader","referral_id")
);
--> statement-breakpoint
ALTER TABLE "alert_outbox" ADD CONSTRAINT "alert_outbox_referral_id_referrals_id_fk" FOREIGN KEY ("referral_id") REFERENCES "public"."referrals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_alert_prefs" ADD CONSTRAINT "member_alert_prefs_attorney_id_attorneys_id_fk" FOREIGN KEY ("attorney_id") REFERENCES "public"."attorneys"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_alerts" ADD CONSTRAINT "referral_alerts_referral_id_referrals_id_fk" FOREIGN KEY ("referral_id") REFERENCES "public"."referrals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_alerts" ADD CONSTRAINT "referral_alerts_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_messages" ADD CONSTRAINT "firm_messages_referral_id_referrals_id_fk" FOREIGN KEY ("referral_id") REFERENCES "public"."referrals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_notes" ADD CONSTRAINT "firm_notes_referral_id_referrals_id_fk" FOREIGN KEY ("referral_id") REFERENCES "public"."referrals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_reads" ADD CONSTRAINT "message_reads_referral_id_referrals_id_fk" FOREIGN KEY ("referral_id") REFERENCES "public"."referrals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "alert_outbox_open_idx" ON "alert_outbox" USING btree ("done_at");--> statement-breakpoint
CREATE INDEX "referral_alerts_lead_idx" ON "referral_alerts" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "firm_messages_referral_idx" ON "firm_messages" USING btree ("referral_id","seq");--> statement-breakpoint
CREATE INDEX "firm_notes_referral_idx" ON "firm_notes" USING btree ("referral_id");