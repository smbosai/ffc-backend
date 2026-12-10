ALTER TABLE "leads" ADD COLUMN "accident_when" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "other_party_type" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "other_party_company" text DEFAULT '' NOT NULL;