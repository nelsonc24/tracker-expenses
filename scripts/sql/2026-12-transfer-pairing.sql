-- Transfer auto-pairing (migration 0015), re-runnable.
-- Apply with:  pnpm db:apply prod scripts/sql/2026-12-transfer-pairing.sql
-- Runs in one transaction: all or nothing. Safe to run again.

-- How a transfer was decided: 'auto', 'manual', 'external', 'untracked' (null = undecided)
ALTER TABLE "transactions" ADD COLUMN IF NOT EXISTS "transfer_match" text;

-- Pairs linked by hand before this change
UPDATE "transactions" SET "transfer_match" = 'manual' WHERE "transfer_pair_id" IS NOT NULL AND "transfer_match" IS NULL;

-- Finding pairs and partners looks rows up by pair id
CREATE INDEX IF NOT EXISTS "transactions_transfer_pair_id_idx" ON "transactions" USING btree ("transfer_pair_id");
