CREATE TABLE "referral_followups" (
	"referral_id" uuid PRIMARY KEY NOT NULL,
	"step" integer DEFAULT 0 NOT NULL,
	"nudged_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "referral_followups" ADD CONSTRAINT "referral_followups_referral_id_referrals_id_fk" FOREIGN KEY ("referral_id") REFERENCES "public"."referrals"("id") ON DELETE no action ON UPDATE no action;