CREATE TABLE "charges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"attorney_id" uuid NOT NULL,
	"referral_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"type" text NOT NULL,
	"adjusts" text DEFAULT '' NOT NULL,
	"amount_cents" integer NOT NULL,
	"terms_version" integer NOT NULL,
	"status" text DEFAULT 'accrued' NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"policy" text,
	"dispute" jsonb,
	"invoice_id" uuid,
	CONSTRAINT "charges_type" CHECK ("charges"."type" in ('lead_fee','signed_fee','credit','adjustment')),
	CONSTRAINT "charges_status" CHECK ("charges"."status" in ('accrued','disputed','void')),
	CONSTRAINT "charges_sign" CHECK (case when "charges"."type" in ('lead_fee','signed_fee') then "charges"."amount_cents" > 0 else "charges"."amount_cents" < 0 end)
);
--> statement-breakpoint
ALTER TABLE "charges" ADD CONSTRAINT "charges_attorney_id_attorneys_id_fk" FOREIGN KEY ("attorney_id") REFERENCES "public"."attorneys"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "charges" ADD CONSTRAINT "charges_referral_id_referrals_id_fk" FOREIGN KEY ("referral_id") REFERENCES "public"."referrals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "charges" ADD CONSTRAINT "charges_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "charges_once" ON "charges" USING btree ("referral_id","type","adjusts");--> statement-breakpoint
CREATE INDEX "charges_firm_idx" ON "charges" USING btree ("attorney_id","at");--> statement-breakpoint
CREATE INDEX "charges_lead_idx" ON "charges" USING btree ("lead_id");