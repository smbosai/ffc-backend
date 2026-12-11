CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"attorney_id" uuid NOT NULL,
	"firm" text NOT NULL,
	"period" text NOT NULL,
	"number" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"lines" jsonb NOT NULL,
	"credit_notes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"issued_at" timestamp with time zone,
	"due_on" text DEFAULT '' NOT NULL,
	"paid_at" timestamp with time zone,
	"void_reason" text DEFAULT '' NOT NULL,
	CONSTRAINT "invoices_status" CHECK ("invoices"."status" in ('draft','issued','paid','void')),
	CONSTRAINT "invoices_numbered" CHECK ("invoices"."status" not in ('issued','paid') or "invoices"."number" <> '')
);
--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_attorney_id_attorneys_id_fk" FOREIGN KEY ("attorney_id") REFERENCES "public"."attorneys"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_one_per_month" ON "invoices" USING btree ("attorney_id","period") WHERE "invoices"."status" <> 'void';--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_number" ON "invoices" USING btree ("number") WHERE "invoices"."number" <> '';