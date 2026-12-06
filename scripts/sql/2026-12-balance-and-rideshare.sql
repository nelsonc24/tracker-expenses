-- Balance date + rideshare module (migrations 0012, 0013, 0014), re-runnable.
-- Apply with:  npm run db:apply -- prod scripts/sql/2026-12-balance-and-rideshare.sql
-- Runs in one transaction: all or nothing. Safe to run again.

-- 0012: the date each account's typed balance is "as of"
ALTER TABLE "accounts" ADD COLUMN IF NOT EXISTS "balance_as_of" date;

-- Existing balances were typed in when the account was created, so anchor them
-- to that day (Sydney time). Change it later in the account's edit dialog.
UPDATE "accounts" SET "balance_as_of" = ("created_at" AT TIME ZONE 'UTC' AT TIME ZONE 'Australia/Sydney')::date WHERE "balance_as_of" IS NULL;

-- 0013: rideshare
CREATE TABLE IF NOT EXISTS "vehicles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
	"name" text NOT NULL,
	"rego" text,
	"fuel_type" text,
	"start_odometer" integer,
	"start_date" date,
	"business_use_pct" numeric(5, 2),
	"debt_id" uuid REFERENCES "public"."debts"("id") ON DELETE set null,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
	"file_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"size" integer NOT NULL,
	"data" bytea NOT NULL,
	"extracted" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "fuel_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
	"vehicle_id" uuid REFERENCES "public"."vehicles"("id") ON DELETE set null,
	"transaction_id" uuid REFERENCES "public"."transactions"("id") ON DELETE set null,
	"log_date" date NOT NULL,
	"odometer" integer,
	"litres" numeric(8, 3),
	"price_per_litre" numeric(6, 3),
	"total" numeric(10, 2) NOT NULL,
	"gst" numeric(10, 2),
	"station" text,
	"fuel_type" text,
	"receipt_id" uuid REFERENCES "public"."receipts"("id") ON DELETE set null,
	"source" text DEFAULT 'manual' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"notes" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "fuel_logs_transaction_unique" UNIQUE("transaction_id")
);

CREATE TABLE IF NOT EXISTS "rideshare_weeks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
	"platform" text DEFAULT 'uber' NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"partial" boolean DEFAULT false NOT NULL,
	"fare" numeric(12, 2) DEFAULT '0' NOT NULL,
	"service_fee" numeric(12, 2) DEFAULT '0' NOT NULL,
	"promotions" numeric(12, 2) DEFAULT '0' NOT NULL,
	"tips" numeric(12, 2) DEFAULT '0' NOT NULL,
	"other_earnings" numeric(12, 2) DEFAULT '0' NOT NULL,
	"your_earnings" numeric(12, 2) DEFAULT '0' NOT NULL,
	"refunds_and_expenses" numeric(12, 2) DEFAULT '0' NOT NULL,
	"tolls" numeric(12, 2) DEFAULT '0' NOT NULL,
	"previous_weeks" numeric(12, 2) DEFAULT '0' NOT NULL,
	"payouts_total" numeric(12, 2) DEFAULT '0' NOT NULL,
	"trip_count" integer DEFAULT 0 NOT NULL,
	"reconciles" boolean DEFAULT true NOT NULL,
	"detail" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "rideshare_weeks_user_week_unique" UNIQUE("user_id","platform","period_start")
);

CREATE INDEX IF NOT EXISTS "fuel_logs_user_date_idx" ON "fuel_logs" USING btree ("user_id","log_date");
CREATE INDEX IF NOT EXISTS "receipts_user_id_idx" ON "receipts" USING btree ("user_id");
CREATE INDEX IF NOT EXISTS "vehicles_user_id_idx" ON "vehicles" USING btree ("user_id");

-- 0014: logbook and other car costs
CREATE TABLE IF NOT EXISTS "driving_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
	"vehicle_id" uuid REFERENCES "public"."vehicles"("id") ON DELETE set null,
	"log_date" date NOT NULL,
	"start_odometer" integer NOT NULL,
	"end_odometer" integer NOT NULL,
	"business_km" integer NOT NULL,
	"purpose" text DEFAULT 'Rideshare driving (Uber)' NOT NULL,
	"notes" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "vehicle_costs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
	"vehicle_id" uuid REFERENCES "public"."vehicles"("id") ON DELETE set null,
	"transaction_id" uuid REFERENCES "public"."transactions"("id") ON DELETE set null,
	"cost_date" date NOT NULL,
	"kind" text NOT NULL,
	"description" text,
	"amount" numeric(10, 2) NOT NULL,
	"gst" numeric(10, 2),
	"interest" numeric(10, 2),
	"receipt_id" uuid REFERENCES "public"."receipts"("id") ON DELETE set null,
	"source" text DEFAULT 'manual' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"notes" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "vehicle_costs_transaction_unique" UNIQUE("transaction_id")
);

CREATE INDEX IF NOT EXISTS "driving_logs_user_date_idx" ON "driving_logs" USING btree ("user_id","log_date");
CREATE INDEX IF NOT EXISTS "vehicle_costs_user_date_idx" ON "vehicle_costs" USING btree ("user_id","cost_date");
