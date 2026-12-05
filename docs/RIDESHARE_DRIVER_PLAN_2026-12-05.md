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

## 6. Questions before building
1. Do you drive only for Uber, or also DiDi or Ola, or Uber Eats deliveries?
2. Is the Nissan (financed through Nissan Financial Services) the car you drive for Uber?
3. Are you already GST-registered and lodging BAS, or do you need help with that part first?
4. Do you get Uber's weekly statement as a PDF or CSV? A sample (with personal details removed) would let us build the importer.
