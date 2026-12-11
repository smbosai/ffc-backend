CREATE TABLE "ad_spend" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"month" text NOT NULL,
	"channel" text NOT NULL,
	"campaign" text DEFAULT '' NOT NULL,
	"campaign_key" text DEFAULT '' NOT NULL,
	"cents" bigint NOT NULL,
	CONSTRAINT "ad_spend_channel" CHECK ("ad_spend"."channel" in ('google_ads','meta','lsa','other')),
	CONSTRAINT "ad_spend_positive" CHECK ("ad_spend"."cents" > 0)
);
--> statement-breakpoint
CREATE TABLE "calls" (
	"id" text PRIMARY KEY NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"channel" text NOT NULL,
	"tracking_number" text DEFAULT '' NOT NULL,
	"campaign" text DEFAULT '' NOT NULL,
	"answered" boolean DEFAULT false NOT NULL,
	"seconds" integer DEFAULT 0 NOT NULL,
	"caller_hash" text DEFAULT '' NOT NULL,
	"last4" text DEFAULT '' NOT NULL,
	CONSTRAINT "calls_channel" CHECK ("calls"."channel" in ('lsa','google_ads','meta','organic','gbp','other'))
);
--> statement-breakpoint
CREATE TABLE "conversion_settings" (
	"event" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"value" text DEFAULT '' NOT NULL,
	CONSTRAINT "conversion_settings_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "tracking_numbers" (
	"number" text PRIMARY KEY NOT NULL,
	"channel" text NOT NULL,
	CONSTRAINT "tracking_numbers_channel" CHECK ("tracking_numbers"."channel" in ('lsa','google_ads','meta','organic','gbp','other'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "ad_spend_one" ON "ad_spend" USING btree ("month","channel","campaign_key");--> statement-breakpoint
CREATE INDEX "calls_caller_idx" ON "calls" USING btree ("caller_hash") WHERE "calls"."caller_hash" <> '';--> statement-breakpoint
CREATE INDEX "calls_at_idx" ON "calls" USING btree ("at");