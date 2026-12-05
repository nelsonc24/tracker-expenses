ALTER TABLE "accounts" ADD COLUMN "balance_as_of" date;--> statement-breakpoint
-- Existing balances were typed in as "Current Balance" when the account was
-- created, so anchor them to that day (Australia/Sydney). Imported transactions
-- dated on or before it are already part of that balance and stop being added
-- a second time. Users can change the date from the account's edit dialog.
UPDATE "accounts" SET "balance_as_of" = ("created_at" AT TIME ZONE 'UTC' AT TIME ZONE 'Australia/Sydney')::date WHERE "balance_as_of" IS NULL;
