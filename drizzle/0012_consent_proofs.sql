ALTER TABLE "leads" ADD COLUMN "consent_proofs" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "click_ids" jsonb;