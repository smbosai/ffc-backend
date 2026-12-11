ALTER TABLE "leads" ADD COLUMN "erasure" jsonb;--> statement-breakpoint
CREATE INDEX "audit_action_idx" ON "audit_events" USING btree ("action");