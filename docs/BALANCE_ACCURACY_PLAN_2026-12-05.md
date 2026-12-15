# Balance Accuracy & Transfer Reconciliation — Analysis and Development Plan

**Date:** 2026-12-05
**Problem reported:** After importing bank CSVs / PDF statements / emails, account balances don't match the bank. When moving money between own accounts, money "looks lost" at the end.

**How this was analysed:** three parallel reviews of the code:
1. Import & parsing (CSV, PDF, email → DB rows, sign handling, dedup).
2. Transfers & ledger (transfer model, pairing, how every total treats transfers).
3. QA & reconciliation:
   - Ran the test suite: 282/282 pass, but none cover balance correctness.
   - Ran a synthetic 4-account import scenario through the real parser and ingest code against an in-memory DB.

The key findings were re-checked against the source.

---

## 1. Root causes (ranked by impact)

### RC1 — "Current Balance" is used as an *opening* balance → imported history counted twice  ⚠️ biggest cause
- `src/components/accounts/add-account-dialog.tsx:253` and `edit-account-dialog.tsx:269` ask for **"Current Balance (AUD)"**.
- `calculateAccountBalance` (`src/lib/db-utils.ts:827-849`) returns `accounts.balance + SUM(all transactions)`.
  - It uses no date anchor and no status filter (pending/cancelled rows count).
  - It returns `0` on error.
- Typing today's balance and then importing 3 months of history adds those 3 months' net flow again. "Fixing" it by editing the balance to match the bank just moves the error.
- `scripts/production-health-check.ts` assumes balance = SUM(transactions), while `scripts/check-complete-access-balance.ts` assumes opening + SUM. The codebase itself disagrees on what the field means.

### RC2 — Transfers are never paired at import; one-sided transfers silently "lose" money
- Ingest works one account at a time (`src/lib/ingest/index.ts:95-138`). `transferPairId` is never set on import and is never used in any calculation.
- If only one leg is imported (the other account is untracked, or not imported yet), net worth drops by the transfer amount. Nothing tells the user.
- UBank "From account"/"To account" columns are defined (`csv-processing.ts:69`) but never read.
- Pairing is manual only (`api/transactions/link-transfers/route.ts`). It checks opposite signs but **not equal amounts** (lines 92-97), and only sees transactions loaded on the client.

### RC3 — Manual transfer + later CSV import = double count
- `api/transactions/transfer/route.ts:73-111` inserts both legs with **no** `duplicateCheckHash` and its own description. Imported rows hash their bank description (`ingest/dedup.ts:17-18`), so they never match.
- Result: A −1000 / B +1000 for a single $500 transfer.

### RC4 — Transfer detection is both too broad and too narrow
- Too broad: the catch-all `/\btransfer\b/`, `payid` and `osko` patterns (`csv-processing.ts:783-791`) also flag payments **to/from other people**. Salary paid by Osko or rent paid by PayID disappears from income/spending.
- Too narrow: deposits like `DEPOSIT FROM COMPLETE ACCESS`, card payments (`BPAY LATITUDE …` / `Payment Received – Thank You`) and round-ups are **not** flagged. They count as both income and expense.
  - In the synthetic test, flagged transfer legs summed to **−$200** instead of 0.
- The server ORs its own detection with the client flag (`ingest/index.ts:128`), so the user can't unflag a row in the preview.
- Setting category "Transfers" doesn't set `isTransfer`, and vice versa (`transactions/[id]/route.ts`).

### RC5 — Transfers excluded inconsistently across totals
Filtered correctly:
- `getTransactionSummary`
- `getCategorySpending`
- mobile dashboard/budgets
- spending-trend
- category-detail
- chat
- transactions page totals

**Not filtered**:
- `api/analytics/route.ts` (income, expenses, merchants, trend)
- `analytics/predictive`
- `analytics/budget-variance`
- `analytics/categories`
- `analytics/merchant-transactions`
- `analytics/activities`
- the dashboard 7-day trend (`dashboard/page.tsx:108`)
- `budgets/page.tsx:326`
- `calculateBudgetSpending` (`db-utils.ts:1028-1043`), which also uses `abs()`, so refunds add to spending

### RC6 — Bank running balance is parsed then thrown away
- Parsed in `csv-processing.ts:906-913` and passed through `ingest/parse.ts:199`, but never written to `transactions.balance` (`ingest/index.ts:114-134`).
- PDF opening/closing balances only go to `console.log` (`import/page.tsx:231-233`).
- **Nothing ever reconciles against the bank's own numbers.** That check would have caught most of the errors here.

### RC7 — Sign / amount parsing bugs
- `cleanAmount` strips `(` `)` **without negating** (`csv-processing.ts:399-400`), so `(45.00)` is saved as **+45**. Confirmed in the synthetic run: the account was off by $90.
- Trailing `-`, `DR` and `CR` are ignored; `parseFloat("50.00DR")` gives 50.
- `amount = credit - debit` (`csv-processing.ts:359`) flips sign if a bank writes debits as `-50` (suspected for some NAB/Westpac exports).
- `parse.ts:48-55`: `parseFloat("1,234")` gives 1 on the JSON path.
- Dates:
  - `parseDate` doesn't validate: `31/02` rolls over to March and 2-digit years land in the 1900s.
  - Its fallback `new Date(str)` reads MM/DD.

### RC8 — Credit-card sign convention not enforced
- `accountType: 'credit'` is not used during import or balance calculation.
- The AI-PDF balance check passes if **either** the asset or the liability convention adds up (`ingest/ai-pdf.ts:57-69`), so a fully inverted statement passes.
  - Failed statements are still inserted.
- Latitude regex PDF parser (`pdf-processing.ts:207-216`):
  - It treats any row whose description isn't "bpay/paymentreceived/refund" as a purchase.
  - It has no balance check at all.
- Accounts page:
  - It excludes credit accounts from `totalBalance`.
  - It counts debt only when the balance is below 0 (`accounts/page.tsx:83-91`).
  - A card entered as a positive amount owed therefore makes the card side of a payment vanish.

### RC9 — Cross-source and edge-case dedup gaps
- The same transaction from CSV and PDF/email gets different hashes: the description differs, and the bank-ID hash is used only when an ID exists (`dedup.ts:11-18`).
- The PDF upload path drops `transactionId`/`reference` and zeroes `balance` (`import/page.tsx:205-218`).
- The occurrence index is counted per import (`dedup.ts:63-69`). An export that starts mid-day and contains only the second of two identical transfers gets the first one's hash and is **dropped**.

### RC10 — Web and mobile disagree
`api/mobile/dashboard/route.ts:23` sums raw `accounts.balance` and ignores transactions. Web uses `calculateAccountBalance`. The same user sees different totals.

---

## 2. Scenario table — what happens today

| Scenario | Today | Effect | Target behaviour |
|---|---|---|---|
| Both legs imported (A −500, B +500) | Flagged by regex (sometimes), never paired | Correct per account (except RC1) | Auto-pair (same abs amount, ±3 days, different own account) |
| Only one leg imported | Inserted, no prompt | Net worth −500, "lost" | "Unmatched transfer" queue: link, create other leg, or mark as external |
| Manual transfer, then CSVs | Both kept | Double count | Import matches existing transfer legs and merges them |
| Card payment (bank −300 / card +300) | Neither is a transfer; card side = Income | Income +300, expense +300 | Treat as transfer pair |
| Osko salary / PayID rent to a third party | Flagged as transfer | Real income/spend vanishes | Transfer only if the counterparty is an own account |
| Category "Transfers" but `isTransfer=false` | Counted as income/expense | Inflated totals | Keep the flag and category in sync |
| `(45.00)` withdrawal | Stored +45 | Account off by 2×45 | Negate; running-balance check flags it |
| Delete/edit one leg of a manual transfer | Other leg untouched | Orphan, drift | Cascade to the pair, or warn |

---

## 3. Development plan

### Phase 0 — Safety net first (≈1–2 days)
Build the tests before changing behaviour, so every later fix is proven.
- [ ] Promote the synthetic multi-account scenario into `tests/reconciliation.test.ts` (in-memory DB). It must fail today on RC1, RC2, RC4 and RC7.
- [ ] Fix the `tests/fixtures/csv/commonwealth.csv` running balance (1099.54 − 508.02 ≠ 586.72).
- [ ] Each bank fixture records its expected opening and closing balance. Assert that the row-by-row chain holds and that opening + Σ = closing.
- [ ] Add `fast-check` property tests:
  - Paired legs sum to 0.
  - Net worth is unchanged by any transfer.
  - Income and expense exclude transfers.
  - Re-importing any subset is a no-op.
  - Import order doesn't change balances.
- [ ] Add a read-only diagnostic script, `scripts/reconcile-accounts.ts`. Per account, it prints:
  - the stored value, calculated value, last bank running balance, and the difference
  - unpaired transfer legs
  - transfer-category rows with `isTransfer=false`

  Run it against prod before and after each phase.

### Phase 1 — Fix the balance model (RC1, RC10) — highest impact (≈2–3 days)
- [ ] Schema:
  - Add `accounts.openingBalance` (numeric) and `accounts.openingBalanceDate` (date).
  - Migrate with drizzle-kit, not ad-hoc scripts. Also add the missing `isTransfer`/`transferPairId` columns to the tracked migrations; they are currently out-of-band in `drizzle/0004–0005`.
- [ ] `calculateAccountBalance` (new signature): `openingBalance + Σ(amount WHERE date >= openingBalanceDate AND status NOT IN ('cancelled'))`.
  - Use SQL `SUM(numeric)`, not float reduce.
  - Throw or return `null` on error instead of `0`.
- [ ] One shared `getNetWorth(userId)`, used by the web dashboard, the accounts page, mobile and chat.
- [ ] Account dialog:
  - Replace "Current Balance" with "Balance as of [date]".
  - Offer "Set from statement": pick the last imported row's bank balance, and the app back-solves the opening balance.
- [ ] Data migration for existing accounts:
  - Default `openingBalanceDate` to the day before the earliest transaction.
  - Where a bank running balance exists, derive `openingBalance` from it (`firstRow.balance − firstRow.amount`).
  - Otherwise keep the current value and flag the account "needs reconciliation".

### Phase 2 — Use the bank's own numbers: statement reconciliation (RC6, RC8) (≈3 days)
- [ ] Persist `transactions.balance` from CSV/PDF in `ingest/index.ts`, and stop zeroing it on the PDF path.
- [ ] Persist statement opening and closing balances on `import_sessions`.
- [ ] Per-import check:
  - Row chain: prev + amount = balance, ±$0.01.
  - Statement total: opening + Σ = closing.
  - Store the result on the import session and highlight rows where the chain breaks in the preview.
- [ ] AI-PDF and Latitude regex parsers: check balances using the **account's** sign convention (credit = liability), not "either fits". A failed check goes to review and is excluded from balances until accepted.
- [ ] Account page "Reconciliation" badge: the app balance vs. the last bank-reported balance as of that date, the difference, and the first date it diverges.

### Phase 3 — Transfers done properly (RC2, RC3, RC4, RC5) (≈4–5 days)
- [ ] **Single source of truth:** a transfer is `isTransfer = true`. Category "Transfers" ⇔ `isTransfer`, kept in sync in the PATCH, bulk and rule paths.
- [x] **Shared `excludeTransfers()` Drizzle condition**, applied to every summing query listed in RC5. Add a test that greps or enumerates the analytics routes so new ones can't regress. *Done 2026-12-15; details below.*
  - Also stop `calculateBudgetSpending` from `abs()`-ing credits. *(done: refunds now lower budget spending)*
- [x] **Auto-pairing service** `src/lib/transfers/match.ts` + `server.ts`, run after every import (and on demand from the Transfers page). *Done 2026-12-06; details below.*
  - Candidates: opposite sign, equal absolute amount (±$0.01), date ±3 days, a different account of the **same user**. Reuse the scoring in `link-transfers-dialog.tsx:71-135`, server-side.
  - Confident unique match: set `transferPairId` on both legs and set `isTransfer`. Ambiguous match: queue it.
  - Card payments: a bank debit matching a credit-account credit forms a pair.
- [x] **Unmatched transfers inbox** (`/transfers`; "create the missing leg" not built: import that account's statement instead) for legs flagged as transfers with no partner, and for unflagged rows that look like transfers. The user can:
  - link to an existing row
  - create the missing leg in an own account
  - mark as an **external transfer** (it really left your money: counts as expense/income, or as a "transfer out" category)
  - unflag (not a transfer)
- [ ] **Narrow regex detection:**
  - Drop the bare `\btransfer\b`, `payid` and `osko` patterns as *definitive*. They only make a row a *candidate*; it is confirmed by pairing or by user rule.
  - Add card-payment patterns.
  - Let the client preview flag win (remove the server OR at `ingest/index.ts:128`).
- [ ] **Manual transfer ↔ import:**
  - The transfer route writes a dedup fingerprint (account, date, amount).
  - On import, a row that matches an existing unimported leg of a manual transfer **adopts** it: it updates the description and bank ID instead of inserting a new row.
- [~] **Leg integrity:** deleting a leg now frees its partner for re-pairing. Editing one leg does not update its pair yet (`transactions/[id]/route.ts`).
- [x] Fix `link-transfers` to require equal amounts *(done)*. The Transfers page links using the database. The old dialog still only searches the rows already loaded.
- [x] Fix `scripts/fix-transfer-transactions.ts` to use the real category name ("Transfers").

### Phase 4 — Parsing hardening (RC7, RC9) (≈2 days)
- [ ] `cleanAmount`:
  - `(x)` → −x
  - trailing `-`/`DR` → negative
  - `CR` → positive
  - a `$` or comma in any position
- [ ] Debit/credit columns: `amount = abs(credit) − abs(debit)`.
- [ ] `parseDate`: validate the day and month (reject `31/02`), use a 2000+ pivot for 2-digit years, and never fall back to `new Date(str)` (MM/DD). Also normalise dates and amounts on the JSON ingest path.
- [ ] Dedup:
  - For rows without a bank ID, include the running balance in the fingerprint; this fixes the mid-day split drop.
  - Cross-source fuzzy match on (account, amount, date ±2d) → mark as possible duplicate instead of inserting silently.
  - Keep `transactionId`/`reference` on the PDF upload path.
- [ ] Generic credit-card CSV: ask the user for the sign convention once per account, and store it on the account.

### Phase 5 — Rollout & verification (≈1 day)
- [ ] Run `scripts/reconcile-accounts.ts` on prod: snapshot before, then apply the Phase 1 data migration plus the auto-pair backfill over history, then snapshot after.
- [ ] Manual check with real statements: for each account, the app balance on the last statement date equals the bank closing balance, and net worth before and after a test transfer is unchanged.
- [ ] Update the "Duplicate-check & import" docs and the import help text on the import page.

---

## 4. Suggested order and effort

| # | Phase | Fixes | Effort | Visible result |
|---|---|---|---|---|
| 0 | Tests + diagnostic script | — | 1–2 d | We can measure the gap per account |
| 1 | Opening balance model | RC1, RC10 | 2–3 d | Balances stop double-counting; web = mobile |
| 2 | Statement reconciliation | RC6, RC8 | 3 d | Every import is checked against the bank |
| 3 | Transfer pairing + exclusion | RC2–RC5 | 4–5 d | "Lost" transfers surface in the inbox; totals ignore transfers everywhere |
| 4 | Parsing hardening | RC7, RC9 | 2 d | Bracketed/DR amounts and edge-case dedup fixed |
| 5 | Prod backfill + verification | — | 1 d | Reconciled production data |

**Quick wins** (under an hour each, can ship before Phase 1):
- `cleanAmount` negates brackets.
- Mobile dashboard uses `calculateAccountBalance`.
- The `link-transfers` equal-amount check.
- `scripts/fix-transfer-transactions.ts` uses the real category name.

## 5. Owner answers (2026-12-05) and resulting decisions

| Question | Answer | Decision / plan change |
|---|---|---|
| 1. Entered today's balance, then imported older statements? | **Yes** | RC1 is confirmed as the main cause. The Phase 1 migration back-solves each account's opening balance from the bank running balance (UBank and CommBank CSVs carry it) or from the PDF statement's opening balance. Where neither exists, the user enters "balance on date X" once in a reconciliation wizard. |
| 2. Banks and file types | UBank, CommBank, Latitude Financial Services, **MyCard**, **Nissan Financial Services**; CSV and PDF statements | Fixture priority: UBank CSV, CommBank CSV, Latitude PDF/CSV, MyCard, Nissan. **Gap:** MyCard and Nissan Financial Services have no parser today. Nissan appears only as a CommBank direct-debit description. Add to Phase 4: a MyCard statement parser (credit account) and a Nissan Financial Services statement parser (loan account, liability). The Nissan direct debit from CommBank is then paired as a **loan repayment transfer**, linked to the existing Debts module, and split into principal and interest when the statement provides it. |
| 3. Money sent to accounts not tracked | User used to type "transfer" or mark it manually; **now enters no description** | Description regex can't be relied on. Phase 3 changes: (a) a transfer to **own** accounts is detected by **amount/date pairing**, not text; (b) an unpaired outgoing payment to someone else (PayID, Osko, BSB transfer) is treated as **money out**: it counts as spending under a new default category **"Payments to people"**, shown as its own line in insights so it doesn't distort categories; (c) the "unmatched transfers" inbox only asks about ambiguous ones, such as a same-amount match with a third party. |
| 4. Credit cards negative in net worth? | Yes | Liability accounts (credit card, MyCard, Latitude, Nissan loan) are stored and shown as negative balances. The account dialog enforces the sign by account type, and `getNetWorth` = assets + liabilities (liabilities already negative). |


## Transfer auto-pairing: what was built (2026-12-06)

- **Matching** (`src/lib/transfers/match.ts`, no database access):
  - A pair is money out of one account and the same amount, to the cent, into a different account within 3 days.
  - A pair is made only when it is clearly the best match for **both** sides: the only candidate, or strictly closer in date. A transfer-like description only breaks a tie. Anything else is listed for the user.
  - Text is not required, because the owner no longer types descriptions. Credit card repayments (bank debit ↔ card credit) pair the same way.
- **When it runs:** after every import (`importTransactions`; it never fails the import), and from the **Find pairs now** button.
- **New column `transactions.transfer_match`:**
  - `auto`: paired automatically
  - `manual`: linked by the user
  - `external`: real money in or out; never auto-paired again
  - `untracked`: a transfer to an own account that isn't in the app
  - Apply with `pnpm db:apply prod scripts/sql/2026-12-transfer-pairing.sql`.
- **Transfers page** (`/transfers`):
  - **Pick the match:** for ties.
  - **No match found:** rows flagged as transfers by their description with no partner. Bulk actions: count as money in/out, or keep as a transfer.
  - **Paired automatically:** recent pairs, each with Unpair.
- **Payments to people** (2026-12-14, `src/lib/transfers/people.ts`):
  - Unpaired rows flagged as transfers only by their wording (PayID, Osko, "Fast Transfer from …", "Transfer to …") count as spending again, under **Payments to people** (money out), or as income, under **Money from people** (money in).
  - Unpaired rows that mention another of the user's accounts (e.g. "Transfer to Ubank …" on a CommBank row) stay transfers. They wait for that statement and show under "Waiting for the other account".
  - These rows stay undecided, so they still pair if the other leg is imported later; they then move to **Transfers**.
  - Categories are created when first needed. They only replace an empty or generic category, so a category chosen by a user rule (e.g. Rent) is kept.
  - "Find pairs now" applies this to rows imported earlier.
- **Not yet:**
  - narrowing the description regex
  - adopting manual transfers on import
  - keeping a pair consistent when one leg is edited

## Transfers left out of every total (2026-12-15)

- **One rule** for what counts as income or spending: not a transfer between own accounts, and not cancelled.
  - SQL: `countedInTotals()` (and `excludeTransfers()`, `countedAmount()`) in `src/lib/transfers/exclude.ts`.
  - Rows already loaded, client or server: `isCountedInTotals()`, `totalSpending()` and `budgetSpent()` in `src/lib/transfers/counted.ts`.
- **Now applied to** everything RC5 listed as unfiltered:
  - the Analytics page (monthly income and spending, categories, top merchants, weekly trend, summary) and its merchant drill-down
  - predictive analytics, budget variance, category stats, the category transaction drill-down
  - activity analytics (overview and single activity)
  - the dashboard 7-day spending trend
  - budget progress on the Budgets page, and `calculateBudgetSpending` (used by chat)
  - the places that already skipped transfers now use the same helper, so they also skip cancelled rows
- **Budget spending:** a refund in a budget's categories now lowers what was spent (never below $0). Before, `calculateBudgetSpending` added refunds to spending and the Budgets page ignored them. A budget with no categories still counts only money out, so income doesn't cancel it.
- **Category stats:** the Transfers category still shows how many transactions it has, but its total is $0.
- **Guard test** (`tests/transfer-exclusion.test.ts`): every route under `src/app/api/analytics/`, plus the dashboard, budgets, mobile and activity analytics files, must use the shared rule.
- `/api/transactions` now also returns each row's `status`.

