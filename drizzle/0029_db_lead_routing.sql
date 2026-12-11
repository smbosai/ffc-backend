CREATE TABLE "firm_turns" (
	"attorney_id" uuid PRIMARY KEY NOT NULL,
	"credit" double precision DEFAULT 0 NOT NULL,
	"turn_at" timestamp with time zone,
	"last_assigned_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "lead_routing" (
	"lead_id" uuid PRIMARY KEY NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"qualified_at" timestamp with time zone,
	"assigned_at" timestamp with time zone,
	"acknowledged_at" timestamp with time zone,
	"outcome" text DEFAULT 'error' NOT NULL,
	"reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"attorney_id" uuid,
	"queue" text DEFAULT '' NOT NULL,
	"reassigned" integer DEFAULT 0 NOT NULL,
	"queued_at" timestamp with time zone,
	"retry_at" timestamp with time zone,
	"retry_tz" text,
	"warm_call_at" timestamp with time zone,
	"held_since" timestamp with time zone,
	CONSTRAINT "lead_routing_reassigned" CHECK ("lead_routing"."reassigned" >= 0)
);
--> statement-breakpoint
ALTER TABLE "firm_turns" ADD CONSTRAINT "firm_turns_attorney_id_attorneys_id_fk" FOREIGN KEY ("attorney_id") REFERENCES "public"."attorneys"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_routing" ADD CONSTRAINT "lead_routing_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_routing" ADD CONSTRAINT "lead_routing_attorney_id_attorneys_id_fk" FOREIGN KEY ("attorney_id") REFERENCES "public"."attorneys"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lead_routing_queue_idx" ON "lead_routing" USING btree ("queue","lead_id");--> statement-breakpoint
CREATE INDEX "lead_routing_recent_idx" ON "lead_routing" USING btree ("submitted_at");