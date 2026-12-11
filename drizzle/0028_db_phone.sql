CREATE TABLE "agent_presence" (
	"agent_id" text PRIMARY KEY NOT NULL,
	"presence" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "phone_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"from_number" text NOT NULL,
	"lang" text NOT NULL,
	"state" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"answered_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"agent_id" text DEFAULT '' NOT NULL,
	"agent_name" text DEFAULT '' NOT NULL,
	"declined_by" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"muted" boolean DEFAULT false NOT NULL,
	"held" boolean DEFAULT false NOT NULL,
	"transferred_to" text DEFAULT '' NOT NULL,
	"disposition" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"lead_id" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "phone_calls_one_open" ON "phone_calls" USING btree ("agent_id") WHERE "phone_calls"."state" = 'active' or ("phone_calls"."state" = 'ended' and "phone_calls"."disposition" = '');--> statement-breakpoint
CREATE INDEX "phone_calls_started_idx" ON "phone_calls" USING btree ("started_at");