Villicus Farm Manager
An offline-first farm operations app for farmers: records, money, partners, crops, livestock and weather in one place.
![Platform](https://img.shields.io/badge/platform-Android%20%7C%20Web%20(PWA)-2e7d32)
![Works offline](https://img.shields.io/badge/works-offline-123d32)
![Built with](https://img.shields.io/badge/built%20with-JavaScript%20%2B%20Capacitor-f7df1e)
![Version](https://img.shields.io/badge/version-2.0.0-blue)
</div>
---
What is Villicus?
Villicus is a farm management app built around how farms are actually run: several fields, several crops each season, partners who share costs and harvest, suppliers and arhtis who are paid on credit, and decisions that depend on the weather and the market.
It replaces the notebook, the loose receipts and the mental arithmetic with one connected record. Everything a farmer enters (a sowing, a fertilizer purchase, a tubewell session, a sale at the mandi) is stored once and then flows into the ledger, the crop's cost report, the partner settlement and the profit figures.
The app is built primarily for farms in South Punjab, Pakistan (kanals, marlas, maunds, PKR, mandi and arhti trade, tubewell irrigation), but the region and currency are configurable.
> **The idea in one line:** Farm → Fields → Seasons → Crop Cycles → Operations → Costs → Yield → Settlement → Profitability
---
Why it helps farmers
The everyday problem	How Villicus helps
"I don't know what this crop really cost me."	Every expense is tied to a field and crop cycle, so cost per acre and per crop is calculated from real entries.
"Did I make a profit on that field?"	Yield, sales and costs are combined into profitability by field, crop and season.
"Who owes whom at the end of the season?"	Partner shares are tracked by percentage, and settlement shows each partner's balance, with payments applied oldest-first.
"I forget who I owe and who owes me."	The Khata keeps a running balance for each supplier, customer, arhti, lender and borrower, with due and overdue amounts.
"What should I be doing in the field this week?"	The crop calendar and advisor place tasks on real dates, starting from the actual sowing date.
"Will the weather ruin my plan?"	Forecasts and weather-risk alerts feed into today's task list.
"I have no signal in the field."	The app works offline. Data is saved on the phone first.
"I lose records when I change phones."	Backup and restore, plus optional cloud sync.
---
Features
Dashboard and daily work
Today's tasks, urgent alerts, active crops, a financial snapshot and weather risk at a glance
One Add Activity entry point for sowing, irrigation, spraying, labour, purchases, sales and other farm events
Task lists and a season planner
Fields and crop cycles
Field profiles with acreage and soil details
Crop cycles per field and season, with a lifecycle and stage tracking
Crop Tracker that compares plan against what actually happened, shows variance and shifts pending task dates when the real timeline changes
Crop Calendar with a "My Farm" view of every task, a year chart of sowing and harvest windows, and a crop planner
Money and accounting
Ledger of every income and expense, linked to fields and crops
Cash flow, receivables and liabilities
Khata: a party ledger for suppliers, customers, arhtis/dealers, lenders, borrowers, banks and labour contractors, with a signed running balance, interest, goods-or-money entries, payment methods (cash, bank, JazzCash, Easypaisa, cheque) and photo attachments
Local Market Price Book: prices you type in yourself, each with a dated history and a staleness warning, used for plan costs and activity hints. The app does not invent or scrape prices.
Partners and settlement
Partner shares weighted across all applicable partners
Harvest flow: record sacks or cotton weights at the scale, then assign to the owner, a partner or storage, or sell with the buyer's cut and split the proceeds
Settlement that shows who took what and who owes whom, with partial payments and PDF or image export
Protection against deleting a partner who still has financial history
Intelligence (advice from a built-in knowledge base)
Farm Advisor: Today list, Sow Now suggestions and crop guides, based on your own records, field profile, weather and entered prices
A built-in, source-linked crop knowledge base covering 34 crops and 7 production domains, with stage-by-stage field guidance and region-bound pest threshold references
Advice is clearly limited by region. For example, an Indian threshold is never shown as a Pakistan spray trigger, and expired dated advisories do not become future tasks.
Water, inventory and livestock
Tubewell registry and session logging
Inventory of inputs and stock
Livestock module for goats, sheep, calves, dairy and poultry, organised as class → group → animal, with counts, feed, health records, sales and per-group profit and loss. It records what was done and does not recommend drugs or doses.
GeoMeasure Pro (included)
A GPS field-measurement tool: walk the boundary or draw on a map to get area in acres, kanals and marlas, with offline map support and a PDF measurement report.
Reports, export and safety of your data
Export to Excel, PDF and image
Backup and restore, with a pre-repair snapshot kept when data is migrated
Optional account and cloud sync (Supabase), with revision checks so a second device cannot silently overwrite newer data
---
How it works
Offline-first. Data is stored on the device (IndexedDB). Weather, maps and cloud sync use the internet only when you ask them to or when a connection is available.
One source of truth. The activity log, crop cycles and fields are the base records. Costs, reports and profitability are derived from them, so figures agree across screens.
Stable IDs. Fields, crops and partners are linked by ID, not by name, so renaming something does not break history.
Tested. The repository includes unit and migration tests plus end-to-end tests of the real screens (run in jsdom).
---
Tech stack
Layer	Technology
App	HTML, CSS and vanilla JavaScript (no framework)
Mobile packaging	Capacitor 7 (Android)
Storage	IndexedDB, with backup files
Offline	Service worker, installable as a PWA
Weather	Open-Meteo
Maps	Leaflet
Exports	SheetJS, jsPDF, html2canvas (loaded on demand)
Cloud (optional)	Supabase Auth and a row-level-secured snapshot table
Crop knowledge	JSON source, with a derived SQLite database for search
Tests	Node test runner, jsdom, fake-indexeddb
---
Getting started
Requirements
Node.js 22
For Android builds: JDK 21 and Android Studio (or the Android SDK)
Run the tests
```bash
npm ci
npm test            # unit and migration tests
npm run test:e2e    # end-to-end regression tests
```
Build the web bundle
```bash
npm run build       # outputs a minified build to www/
```
Build the Android app
```bash
npm run cap:sync        # build and sync to the Android project
npm run android:open    # open in Android Studio
```
A debug APK is also built automatically by the Build Android APK GitHub Actions workflow on every push to `main`, and it can be run manually from the Actions tab. Release signing is used only when the signing secrets are configured.
Optional: enable cloud accounts
Cloud sync needs your own Supabase project. See `supabase/README.md` for the steps. Without it, the app works fully on the device.
---
Project structure
```
├── index.html, app.js, style.css   Main app shell and core logic
├── engine.js                       Alerts and derived intelligence
├── khata.js                        Party ledger
├── harvest-flow.js                 Harvest, sale and settlement flow
├── crop-tracker.js, crop-calendar.js, plans-v2.js, farm-operations.js
├── farm-advisor.js, farm-knowledge.js, price-book.js
├── livestock-core.js, livestock.js
├── geomeasure.html                 GPS area measurement tool
├── cloud-sync.js, supabase/        Optional cloud accounts
├── knowledge/                      Crop intelligence database and sources
├── android/                        Capacitor Android project
├── docs/                           Privacy policy and Play data-safety notes
├── scripts/                        Build scripts
└── tests/                          Unit, migration and end-to-end tests
```
---
Privacy
Farm data stays on the device unless you turn on cloud sync.
Location is used for weather (coordinates are sent to Open-Meteo) and for field measurement. The camera is used only to attach photos to records.
A draft privacy policy and Google Play data-safety notes are in `docs/`. Fill in the placeholders and review them before publishing. They are not legal advice.
---
Current status and limitations
Being upfront about where the project stands:
Cloud sync and sign-up are not live until a Supabase project is created and configured.
Changing the display currency relabels existing amounts and does not convert them.
The data migration has been tested against fixtures, not against a live farm database.
The Android build has not been smoke-tested on a physical device in this repository's records.
Advice and thresholds are reference material, not a substitute for local agronomists, extension services or veterinarians. Livestock health guidance in particular is record-keeping only.
Some crops (for example canola and linseed) still need dedicated guides.
See `FIXES.md` for the full audit and repair notes.
---
Contributing
Issues and pull requests are welcome. Please run `npm test` and `npm run test:e2e` before submitting. To change crop guidance, edit the canonical JSON in `knowledge/crop-intelligence-database/` (see its README) rather than the generated files.
---
License
Add your license here (for example MIT) and include a `LICENSE` file.
---
<div align="center">
Villicus Agritech Solutions: practical tools for people who grow food.
</div>
