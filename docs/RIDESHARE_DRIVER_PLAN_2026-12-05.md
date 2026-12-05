# Rideshare (Uber) Driver Module — Development Plan

**Date:** 2026-12-05
**Request:** Somewhere to log kilometres and petrol cost, upload the receipt (for tax), and an insight showing **cost vs profit** of driving for Uber.

> Tax notes below summarise general ATO rules for rideshare drivers. Confirm specifics (rates, method choice, GST/BAS) with your tax agent. The app should keep rates configurable, not hard-coded.

---

## 1. What exists today that we can build on

| Existing | Where | Reuse |
|---|---|---|
| Tax page with deductible tagging (`vehicle_travel` category) and FY handling | `src/app/(dashboard)/tax/page.tsx`, `docs/TAX_RETURN_FEATURE.md` | Rideshare deductions feed into the Tax summary |
| WFH daily log pattern (`wfh_logs`: one row per day, unique by user and date) | `src/db/schema.ts:898` | Same pattern for shift logs |
| Bank transactions (fuel already appears as card purchases; Uber payouts as deposits) | `transactions` table | Link logs to transactions so costs aren't counted twice |
| Debts module | `src/db/schema.ts:486` | The Nissan car loan; only **interest** is a business cost |
| Gemini via `@ai-sdk/google` (already used for PDF parsing and chat) | `src/lib/ingest/ai-pdf.ts` | Read receipt photos: litres, price per litre, total, GST, station, date |
| **No file storage yet** | — | Add **Vercel Blob** (the app is on Vercel). Serve files only through an authenticated API route that checks ownership; never expose public guessable URLs. |

---

## 2. Feature scope

### 2.1 Vehicle
One-time setup: name, rego, fuel type, odometer at start, date started rideshare, linked loan (Debts) and linked fuel card or account.

### 2.2 Fuel log (the core ask)
Quick mobile form, usable at the pump:
- **Fields:** date, **odometer**, litres, price per litre, total $, GST (defaults to total ÷ 11), station, fuel type, **receipt photo or PDF**, notes.
- **Smart fill:** snap the receipt, Gemini fills the fields, and the user confirms.
- **Auto-link** to the matching bank transaction (same amount, ±2 days, fuel merchant such as BP, Ampol, 7-Eleven, Shell). The transaction is tagged deductible (`vehicle_travel`) and shows a 📎 receipt icon. If no transaction matches (e.g. cash), the log itself is the expense record.
- **Derived values:** km since last fill, **L/100 km**, **fuel cost per km**.

### 2.3 Driving log (shifts)
Per day or shift:
- date, platform (Uber, DiDi, Ola…), start/end odometer **or** business km, online hours, trips
- gross fares, tips, platform fees, **net payout**

**Import:** the Uber weekly earnings statement (CSV/PDF) is parsed to fill earnings automatically (later phase). The payout is matched to the Uber deposit in UBank or CommBank, so income isn't counted twice and the balance plan's transfer logic doesn't misclassify it.

### 2.4 Other car costs
Tag existing transactions as rideshare costs by category or rule:
- rego, CTP, insurance, servicing, tyres, car wash, tolls, parking, phone/data, rideshare insurance
- **loan interest** (from the Nissan statement)

These costs are shared between business and personal use: the app applies a **business-use %** to them. Platform fees and tolls on trips are 100% business.

### 2.5 Business-use % (logbook)
The ATO logbook method needs a continuous **12-week logbook** that records business km.
- The app tracks a 12-week window and computes **business-use % = business km ÷ total km**.
  - Total km comes from odometer readings: fuel logs plus shift logs.
- Supports the alternative **cents-per-km** method, which has an annual km cap. Rate and cap are configurable per FY in settings.
- Shows both deduction estimates side by side, so the user and their agent can pick.

### 2.6 Insights: "Is driving worth it?"
A Rideshare dashboard by week, month or FY.

| Metric | Formula |
|---|---|
| Gross earnings | fares + tips |
| Platform fees | from statements |
| Net earnings | payouts |
| Fuel cost | Σ fuel logs |
| Other running costs | Σ tagged costs × business-use % |
| Depreciation / loan interest (optional) | configurable |
| **Profit** | net earnings − all costs |
| **Profit per hour** | profit ÷ online hours (compare with a set target hourly rate) |
| **Profit per km**, **cost per km** | ÷ business km |
| Fuel efficiency trend | L/100 km over time; spikes may mean a car issue |
| Break-even | minimum $/km needed to cover costs |
| Best days and hours | net $/hr by weekday (once shift times exist) |

Charts:
- **Earnings vs costs**: stacked bars by week, with a profit line.
- **Cost breakdown** donut: fuel, maintenance, insurance, fees, interest.
- A **"set aside for tax"** card: an estimated tax and GST reserve on profit, so the user isn't surprised at lodgement.

### 2.7 Tax & records
- **GST:** rideshare drivers in Australia must be registered for GST from the first dollar. Store GST on every fuel and cost receipt, and provide a **BAS helper** for the quarter: GST collected on fares and GST credits on costs × business %. This is a later phase.
- **Tax page integration:** a new "Rideshare (sole trader)" section showing business income, deductions by method, and net business income, kept separate from salary.
- **Records:** the ATO requires records to be kept for **5 years** from lodgement. Receipts are never auto-deleted.
- **Export:** an FY ZIP with a CSV of logs and costs plus all receipt files, for the tax agent.

---

## 3. Data model (new tables in `src/db/schema.ts`)

```
vehicles(id, userId, name, rego, fuelType, startOdometer, startDate, debtId?, isActive)
fuel_logs(id, userId, vehicleId, date, odometer, litres, pricePerLitre, total, gst,
          station, fuelType, transactionId?, receiptId?, notes)
driving_logs(id, userId, vehicleId, date, platform, startOdometer?, endOdometer?,
             businessKm, onlineHours, trips, grossFares, tips, platformFees, netPayout,
             payoutTransactionId?, source('manual'|'uber_csv'|'uber_pdf'), notes)
receipts(id, userId, blobKey, fileName, mimeType, size, uploadedAt,
         extracted jsonb)            -- Gemini OCR result, kept for audit
rideshare_settings(userId, financialYear, deductionMethod('logbook'|'cents_per_km'),
                   centsPerKmRate, centsPerKmCap, logbookStart, businessUsePct,
                   gstRegistered, targetHourlyRate)
transactions: + rideshareCostType?, + businessUsePct?   (or a small join table)
```
Generate the migrations with drizzle-kit. The balance plan found that columns added out-of-band caused drift.

---

## 4. Phases

| Phase | Scope | Effort |
|---|---|---|
| R1 | Vehicle, **fuel log** form (mobile-first), **receipt upload** (Vercel Blob plus an authenticated download route), list and edit | 2–3 d |
| R2 | Receipt OCR with Gemini prefill; auto-link fuel logs to bank transactions and tag them deductible | 1–2 d |
| R3 | Driving/shift log, manual earnings entry, link payouts to Uber deposits | 2 d |
| R4 | **Rideshare insights dashboard** (profit, $/hr, $/km, cost breakdown, fuel trend, tax-reserve card) | 2–3 d |
| R5 | Logbook (12-week) and business-use %; cents-per-km vs logbook comparison; Tax page section and FY export ZIP | 2–3 d |
| R6 | Uber earnings statement import (CSV/PDF); BAS/GST quarterly helper | 2–3 d |

**Tests:**
- unit tests for the metrics (profit, L/100 km, business %, deduction methods)
- receipt upload authorisation: user A must not be able to fetch user B's receipt
- the fuel log ↔ transaction link doesn't double-count costs

## 5. Recommended order with the balance plan
1. Balance plan **Phase 0, quick wins and Phase 1**: balances become trustworthy, and Uber payouts and fuel purchases sit in correct accounts.
2. Rideshare **R1–R2**: start logging fuel and receipts straight away, since records build up over time.
3. Balance **Phase 2–3**: reconciliation and transfers.
4. Rideshare **R3–R5**: earnings, insights, tax.
5. Balance **Phase 4–5**, plus MyCard and Nissan parsers, then Rideshare **R6**.

## 6. Owner answers (2026-12-05)

| Question | Answer | Effect on the plan |
|---|---|---|
| Platforms | Uber only for now; others later | `platform` stays a column on every earnings row; the importer is per platform (`src/lib/rideshare/<platform>-statement.ts`) behind one interface, so DiDi, Ola or Uber Eats can be added later without schema changes. |
| Nissan is the Uber car? | Yes | Vehicle is linked to the Nissan Financial Services loan in Debts. Only the **interest** portion × business-use % is a deductible cost. Principal repayments are a transfer to a liability, not an expense. Depreciation of the car is available under the logbook method. |
| GST / BAS | **Not registered yet**; needs help | New **R0 phase: GST setup checklist** (below), done first. |
| Uber statements | Weekly PDF; owner supplied a merged file of all weeks | **Importer parser built** (section 7). |

## 7. Uber statement importer: status

The parser is done; it doesn't write to the database or have a screen yet.
- `src/lib/rideshare/pdf-lines.ts` rebuilds each line of the PDF with its column positions, using `pdf2json`, which the app already uses.
- `src/lib/rideshare/uber-statement.ts` is a pure parser. For each week it reads:
  - starting and ending balance, earnings, refunds and expenses, events from previous weeks
  - payouts, with the date they went to the bank
  - the earnings breakdown: fare (surge, wait time, fuel surcharge…), service fee, promotions and quests, tips, booking-fee pass-through, cancellations
  - tolls
  - every trip, with date, product (UberX, POOL, Uber Pet…) and earnings
- It handles:
  - merged files in any order; repeated weeks are skipped (the owner's file contained the 27 Jul week twice)
  - partial weeks (e.g. "23 Nov 4 am – 23 Nov 3 pm")
  - weeks with only some table columns, and amounts that merge into one cell
  - "Sept" month spelling and new-year weeks
- **Every week is checked against Uber's own balance:** start + earnings + refunds + previous weeks − payouts = end. A week that fails is flagged, not trusted.
- CLI: `npx tsx scripts/parse-uber-statement.ts <file.pdf> [--json]` prints the weekly table (read-only).
- Tests: `tests/uber-statement.test.ts` (11 tests, synthetic data; the real statements contain personal details and are **not** committed).

**Result on the owner's file:** 169 pages, 22 weeks (27 Jul – 23 Nov 2026), 4 duplicate pages skipped.
- All 22 weeks reconcile to the cent.
- Trip rows add up exactly to the weekly totals.
- 974 trips.

| Total 27 Jul – 23 Nov 2026 | A$ |
|---|---|
| Gross fares | 21,417.08 |
| Uber service fee | −5,757.10 (26.9% of fares) |
| Promotions (quests) | 675.00 |
| Tips | 96.00 |
| **Net earnings** | **16,430.98** |
| Toll reimbursements | 485.79 |
| Paid to bank | 16,738.68 |
| Average net per full week (3 Aug – 22 Nov, 16 weeks) | ≈ 1,003.88 |
| Average net per trip | ≈ 16.87 |

Fuel, car and loan costs aren't recorded yet, so **profit is not known yet**; the fuel log (R1) supplies it.

**Next steps for the importer:**
- a `rideshare_weeks` / `rideshare_trips` table
- an upload screen with a preview that shows the reconcile status
- dedup by (platform, periodStart, periodEnd)
- each payout linked to its bank deposit (date ±2 days, same amount)

The deposits are tagged as rideshare income, not transfers.

## 8. R0 — GST & ABN setup (help for the owner)

General guidance only. Confirm with a registered tax or BAS agent, ideally before the next BAS due date.

1. **Get an ABN** as a sole trader: free, at the Australian Business Register (abr.gov.au). The activity is ride-sourcing or taxi services.
2. **Register for GST.** The ATO requires anyone who provides ride-sourcing (taxi travel) to be registered for GST **from the day they start**, whatever their turnover; the $75k threshold does not apply. Register through ATO Online services (via myGov) or ask a tax agent to do it.
   - Since driving started around **late July 2026**, the registration will probably need to be **backdated** to that date.
3. **Enter your ABN and GST status in the Uber driver app or website** (tax settings). Uber then issues tax invoices on your behalf to riders.
4. **Lodge a BAS**, usually quarterly. The July–September 2026 quarter may already be due, so ask the agent about catching up.
5. **Keep records for 5 years:** Uber statements and tax summaries, fuel and car receipts, the logbook. This app will store them.

**Rough idea of the GST position for 27 Jul – 23 Nov.** These are estimates for planning, not advice:
- GST payable ≈ 1/11 of gross fares = 21,417.08 ÷ 11 ≈ **A$1,947**.
- Possible credits:
  - ≈ 1/11 of the Uber service fee (≈ A$523)
  - GST on fuel, servicing, tyres, phone and similar, × business-use %. This is why logging fuel receipts matters.
- **Net GST is likely somewhere around A$1,000–1,400 for the period** depending on car costs. Setting aside ≈ 7–9% of gross fares is a sensible reserve until the agent confirms.
- Income tax is separate: the profit is added to any other income on the tax return.

The app will help with this:
- **"Tax & GST reserve" card** (R4): GST collected − GST credits for the current quarter, plus an income-tax reserve estimate on profit.
- **BAS helper** (R6): the figures for G1 (total sales), 1A (GST on sales) and 1B (GST on purchases) for the quarter, from imported statements and receipts.
- **Settings:** an `abn`, `gstRegisteredFrom` date and BAS frequency in `rideshare_settings`. GST figures before the registration date are still calculated, so backdating can be handled.

## 9. Built so far (2026-12-05)

**Balance fixes** (commit "fix(balances)…"):
- Migration `0012_balance_as_of`: each entered balance is dated, and only later transactions are added.
- Shared net worth: one calculation for the web app and mobile.
- Sign parsing fixes for bracketed amounts, trailing minus, and DR/CR suffixes.
- The bank's running balance is stored on each imported row.
- Linking two transactions as a transfer now requires equal amounts.
- `scripts/reconcile-accounts.ts` compares each account with the bank, read-only.

**Rideshare page** (`/rideshare`, sidebar "Rideshare"; migration `0013_rideshare`):
- Car setup: name, rego, fuel type, the date you started driving and the odometer then, and your business-use % from the logbook.
- **Petrol from bank imports goes into the fuel log automatically.**
  - Covers card purchases on or after the start date at BP, Shell, Caltex, Ampol, 7-Eleven, United, Metro, Liberty, Coles Express and other stations.
  - Each bank transaction is linked to at most one entry.
  - "Not fuel" hides one (e.g. snacks at 7-Eleven) and it doesn't come back.
  - A fill-up typed in by hand is merged with the matching bank purchase (same amount, ±2 days), so fuel is never counted twice.
- Add or complete a fill-up: odometer, litres, $/L, total (any two give the third), station, notes.
  - **Receipt photo or PDF**: shrunk in the browser and stored privately; only the owner can open it.
  - The form notes that receipts should be kept for 5 years and that a tax invoice is needed for purchases over $82.50 to claim the GST.
- Fuel stats: total spent, L/100 km, fuel cost per km, GST in fuel, and how many fill-ups are missing details or receipts.
- **Import Uber statements**: one or more PDFs, uses the parser from section 7.
  - A full week replaces a partial one; a partial statement never overwrites a full week.
  - Weeks that don't reconcile are reported.
- **Profit:**
  - cards for income, fuel (Uber share), profit (with profit per trip) and GST to set aside
  - a month-by-month table: fares, Uber fee, income, fuel, profit, trips, GST estimate

**Added on the same day** (migration `0014_logbook_car_costs`):
- **Logbook:** one entry per shift, with start and end odometer and any personal km during the shift.
  - Business-use % = Uber km ÷ total km. Total km comes from every odometer reading in the period, including the fuel log.
  - Shows progress toward 12 continuous weeks, and has a "Use X%" button that writes the result to the car settings.
  - Owner estimates about 90%; the logbook is what backs that up for the ATO.
- **Other car costs from bank imports:**
  - Covers insurance, rego/CTP, servicing, tyres, tolls (Linkt etc.), parking, car wash and the **Nissan Financial** repayments.
  - Same rules as fuel: one entry per transaction, "not a car cost" dismissals stick, and costs can also be added by hand with a receipt.
  - Loan repayments count only the **interest** the user enters (from the Nissan statement).
- **Profit:** = income − (fuel + other car costs) × business-use %. The monthly table now has an "Other car" column, and the GST credits include car costs (none on rego and loans).
- **Uber payouts matched to bank deposits:** same amount, from 1 day before to 4 days after the payout date, each deposit used once.
  - Shows "x of y payouts found", and lists the missing ones so you know which bank file to import.
- **Receipts read by AI** with the user's Gemini key from Settings. The form is pre-filled with date, station, litres, $/L and total, and only empty fields are filled.
  - Warns if the receipt total differs from the bank amount, or if it isn't a fuel receipt.
  - Without a key, nothing changes.

- **BAS helper** (Rideshare page, `src/lib/rideshare/bas.ts`, `GET /api/rideshare/bas`): one entry per quarter, from the first Uber week or purchase to today. By default it shows the latest quarter that has ended.
  - **G1:** gross Uber fares in the weeks starting in the quarter (cash basis).
  - **1A:** G1 ÷ 11.
  - **1B:** service fee ÷ 11, plus the business share of the GST on fuel and car costs. It uses the GST typed from a receipt when there is one, otherwise 1/11; rego and loans have none.
  - **Net:** 1A − 1B, shown as pay or refund.
  - **Due date and status** (in progress, due, past due).
  - **Kept out of G1 for the agent to decide:** quests/promotions, tips and toll reimbursements.
  - **Missing tax invoices:** purchases over $82.50 with no receipt are listed.
  - **Copy and CSV:** the figures can be copied, and all quarters downloaded as a CSV.
  - Not yet: ABN and GST registration date settings. Every quarter is calculated, including any before registration.

**Not yet:**
- a "Rideshare" section on the Tax page and the FY export ZIP for the tax agent
- per-day earnings / $ per hour insights (needs shift times)

## 10. Updated build order
1. **R0** (owner, with a tax agent): ABN + GST registration. The app needs nothing for this.
2. Balance plan Phase 0, quick wins and Phase 1.
3. **R1–R2**: vehicle, fuel log, receipts with OCR.
4. **R3**: Uber statement import, using the finished parser: tables, upload screen, payout ↔ bank deposit matching.
5. **R4**: profit dashboard and tax/GST reserve card.
6. Balance plan Phase 2–3.
7. **R5–R6**: logbook, Tax page section, BAS helper. Then balance Phase 4–5 with the MyCard and Nissan importers.
