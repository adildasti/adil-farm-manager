# Villicus Crop Knowledge Base

Version 0.12.0 is the canonical in-house knowledge source used by the integrated Villicus Farm Manager. The app keeps its farm workflows and calendar, while this package supplies the crop and enterprise library, evidence, playbooks, region limits, thresholds, plan lessons, stage guidance and exact Market Prices keys.

## Canonical data and search

- `villicus-crop-knowledge.json` is the canonical UTF-8 data file. It contains stable crop IDs, regional coverage, source records, source reviews, searchable local document text, and source claims.
- `villicus-crop-knowledge.sqlite` is built from that JSON. It contains normalized tables and full-text search across crops, both guide layers, advice, source summaries, source claims, and all locally extracted text.
- `SOURCE_REGISTER.md` is a human-readable list of the supplied URLs and local source files, hashes, review status, and extraction results.
- `FIELD_PLAYBOOKS.md` summarizes the low-capital decision ladders and source-specific threshold examples.
- `INTELLIGENCE_DISPLAY.md` defines purpose-driven retrieval and how to show current, regional, economic and safety context in a useful farm card.
- `MARKET_PRICE_INTEGRATION.md` documents the integrated exact-key link to the app's manual Local Market Price Book, market-profile isolation, legacy-price handling, and remaining provenance limits.
- `PLAN_REUSE_REVIEW.md` shows what was reused, qualified or rejected from the two time-bound plans without dropping their source text.
- `extract_source_text.py` extracts page-labelled PDF, PPTX, and Markdown text. Original files remain in the user's source folder; the extracted text is embedded in the JSON when available.

The package contains 34 crop records and 7 production domains. The 31 crop and 7 domain reference guides remain available for broad search. Its action-oriented `field_guides` collection contains 14 crop guides and 7 production-domain guides, organized by observed stage with tasks, explicit avoid notes, overlooked practices, soil precautions and evidence links. The database now has 49 stage-triggered field moments, including 14 wheat prompts and crop-specific prompts across the user-supplied enterprises. Four moments filter by recorded salinity or clay texture for potato, onion, citrus and maize; they connect Punjab soil/water testing to current Market Prices without inventing lab fees. New small-ruminant prompts cover newborn colostrum checks, diarrhea triage and suspected PPR response; a calf prompt checks clean water, starter intake and measured growth; a silage harvest prompt adds a low-cost representative-sample dry-matter method. The creep-feeding case distinguishes the confounded pilot, later randomized local-feed trial and historical Dadu demonstration, rather than presenting one mortality comparison as a general outcome. The dataset contains 21 story/case records with geography and evidence limits, 27 region-bound pest-threshold references, and 21 staged guides. Five Punjab threshold entries preserve missing sampling details and remain monitoring references, never automatic spray triggers. The Multan mango study is cultivar-specific; the Kenya FAO scouting case is a programme account, not a controlled yield comparison. Soil texture has 12 classes; salinity and sodicity remain separate axes.

The supplied Mung 1509 and Taunsa 2026 plans remain searchable historical sources; expired forecasts and fixed dates do not become future calendar tasks. The database preserves the 19 supplied Zartash pages and 38 unique local source contents across 41 supplied files. It also includes 10 decision playbooks, 27 region-bound economic-threshold examples, 9 lessons from both dated plans and 101 stable market price keys. New exact keys include wheat straw/bhusa output and soil/water lab analysis; the app can create their custom quote items in Market Prices and reuse the prices in planning/advice. Online sources are attributed summaries and direct links; supplied local text is embedded when available.

The supplied app's 21 crop-calendar templates were mapped onto stable crop IDs and folded into those crop records. Chemical spray events were omitted from the auto-calendar; use the source-backed scouting and threshold playbooks for pest decisions. Imported calendar templates are explicitly marked South Punjab reference-only and have not been independently revalidated. Canola and linseed have catalog identities and imported references but still need dedicated guides. Sunflower has a stage reference only and needs primary sources.

## Build and verify

Python 3.10+ with its standard library is sufficient to validate and build SQLite. Text extraction uses `pypdf`; extracting `.pptx` also uses `python-pptx`.

```powershell
py -3 build_database.py --validate-only
py -3 build_database.py
```

Verify local files against their SHA-256 hashes:

```powershell
py -3 build_database.py --validate-only --source-folder "C:\Users\adild\OneDrive\Personal Documents\Desktop\OneDrive_1_11-22-2026"
```

To refresh local text after adding or changing files:

```powershell
py -3 extract_source_text.py --source-root "C:\Users\adild\OneDrive\Personal Documents\Desktop\OneDrive_1_11-22-2026" --advisory-dir "C:\Users\adild\OneDrive\Personal Documents\Desktop\OneDrive_1_11-22-2026\Advisory"
```

The JSON is the single edit point for crop intelligence. Expand research, sources, thresholds, field moments, stories, soil context and price-key links in the canonical knowledge JSON. Expand chronological operation tasks and budget line items in crop-operation-library.json. Generated farm-knowledge-data.js, SQLite and SOURCE_REGISTER.md are build outputs; do not edit them by hand. The app build generates `farm-knowledge-data.js` for offline use; this package also builds SQLite for search, review and external tools. For a database-only update, edit the canonical JSON and (if needed) the operation library, increment `dataset.version`, validate and rebuild, then publish the data files. The installed app accepts a compatible newer version without replacing fields, cycles, ledgers or other farm records; no app-code update is needed while the schema remains compatible. The validator checks unique IDs, crop/region/source/guide/playbook/threshold/price-key links, source documents and claims, detailed field-guide stages, local source hashes, duplicate counts and date windows.

## Farm Intelligence and economics

Every crop and production domain has a broad reference guide with cost drivers, soil/constraint context, nonnegotiables and local evidence gaps. The 21 field guides add staged tasks and enterprise routines. Forty-nine field moments link to crop or enterprise stages, relevant soil profiles, sources and four quality checks: reliable, relevant, cost-saving and real/actual. Out-of-region cases and incomplete thresholds remain visibly qualified. Crop-cycle generation uses authored crop operations and adds only region-matched calendar tasks. A farmer can correct observed stage/date; only pending tasks shift. These guides do not invent planting dates, varieties, input rates, pest thresholds, feed formulas or veterinary schedules.

The economics layer uses current farmer-entered prices and costs. It separates gross margin from net return after land, labor, finance, machinery and other opportunity costs. Compare alternatives with a partial budget and conservative/base/favorable scenarios. For vegetables and orchards, include grade, sale channel, storage, transport, commission, shrink and payment delay. For livestock, track feed cost per unit of saleable milk, eggs or liveweight gain and mortality. For silage, calculate cost per usable dry matter delivered rather than tonnes harvested. For preservation, calculate cost per safe saleable finished unit and validate the process.

The cited evidence shows tradeoffs rather than universal winners. A 2025 South Punjab wheat survey found higher net returns associated with reported climate-smart practice adoption, but the observational design cannot show that any one practice caused the difference. A four-year Pakistan rice trial reported competitive AWD/no-till and narrow-bed systems on silty loam, but variety and irrigation schedule changed results and the accessible abstract does not name the site. A five-year Multan study found harvest timing affected next-season yield in Sammar Bahisht Chaunsa; its window does not transfer automatically to other cultivars. Earlier Faisalabad rice research found water-saving and cash-return rankings differed. Punjab wheat studies found bed planting could increase costs and returns together. Punjab vegetable surveys identify sale channel, credit, storage and commission as important profitability factors. ACIAR's Punjab/Sindh small-ruminant work found extra feed profit depends on the value of additional gain. These are testable local hypotheses; historical prices and effect sizes are not current forecasts.

New Punjab entries include chickpea Helicoverpa, citrus psylla, maize Helicoverpa on cobs, chilli whitefly and tomato fruit borer. Several public table entries omit sample size, crop stage, leaf position or percentage denominator; those gaps are explicit and must be confirmed before action. The India research layer is intentionally region-bound. It includes Indian government IPM thresholds, Punjab/Anand chickpea trials, wheat aphid, maize fall-armyworm and sugarcane shoot-borer references, an ICAR cotton pink-bollworm guide, potato pest/disease references, ICAR mango/citrus surveillance values, national vegetable schedule thresholds for tomato and chilli, four differing onion-thrips references, ICAR soil-sodicity research, PAU's lower-capital surface-seeding route, and onion/garlic curing references. Threshold records retain geography, sample units, crop stages, trial assumptions and disagreements; they are not Pakistan spray triggers. The lower-capital residue option appears beside manual, custom-hire and machine paths, with field prerequisites and a local strip-trial requirement.

The threshold model stores the conceptual EIL relationship `EIL = C / (V × I × D × K)` for approximately linear injury-response systems: control cost, crop value, injury per pest, damage per injury and control efficacy all matter. A live market quote may update cost/value inputs, but cannot create a local threshold when crop damage, stage, sampling, pest growth and tactic efficacy have not been measured. The reference threshold records remain unchanged; any future local calculation should be a new dated, region-bound record with its input-price snapshot and evidence.

## Make the database appear as useful guidance

`decision_playbooks` contain conditions, crop stage, inspection steps, low-capital options, escalation limits, price keys and sources. Each crop/domain guide links to playbooks and `market_price_keys`. `economic_thresholds` keep source geography, crop stage, sampling method, criteria and transfer limits together. `retrieval_contract` describes how an app can combine the farmer's current context, guide, playbook, dated advisories, evidence and current prices into a short action card. It suppresses expired entries and forbids using an Indian threshold as a South Punjab instruction.

`plan_lessons` translates the Mung 1509 plan and “Agricultral plan 2026” into nine verified, qualified or rejected reusable lessons. The original source text remains searchable. Fixed 2026 weather, dates, doses and spray calendars remain historical claims; reusable principles are expressed as future decision rules and checked against independent sources.

## Local Market price contract

The package defines stable output/input price keys and maps them to matching built-in Price Book IDs where available. The integrated app opens or creates the matching item in Market Prices; custom knowledge items retain their stable price-key mapping. Wheat straw/bhusa and soil/water lab analysis are custom quote keys, so their local rates can update without an app-code change. No live amount or historic study price is embedded.

The app Price Book remains farmer-entered. `MARKET_INTEL.getPrice()` / `getInput()` returns prices, units, source notes and dates, with a 14-day stale rule. The integrated guidance reads only exact built-in item bindings or a custom item explicitly linked to a stable knowledge price key. It preserves the original entered unit and shows missing or stale quotes; it does not perform foreign-exchange conversion or claim a current feasibility forecast without the required farm data.

## Source status and coverage

Every supplied source remains registered, including the two internal Taunsa plans. The impossible `31 April 2026` date is a review flag on `Agricultral plan 2026.pdf`; it does not remove the plan or its claims. Both plans and their full searchable text are retained with their original source status. The Mung 1509 plan includes four identical supplied copies. The impossible date and expired forecast windows are use limits, not deletion reasons; neither plan supplies current calendar instructions.

The Advisory folder's 12-page file named `Production Plan Maize.pdf` is catalogued as wheat because its first page says “Wheat Production Plan by GROWTECH.” The separate root-level `Production Plan Maize.pdf` is a different file, kept separate by path and hash. It has no meaningful text layer.

The extracted text status is explicit. The official scanned Urdu plans and `Wheat Deep Study.pdf` have no usable text layer; old `.ppt` files need manual conversion. Their source paths, hashes, page counts, and gaps remain in the package. The image-only wheat study has a searchable article summary, with its match marked tentative. New online sources are attributed summaries with links and limitations, not copied full text. No OCR content is invented.

GROWTECH documents and Zartash pages are captured as source material. Their dates, regional scope, conflicting claims, old cost figures, chemical statements, and food-safety details remain visible with review flags. `reviewed_reference` means a source summary was checked; it does not authorize an action. Active dated entries include the time-bounded Punjab wheat bulletin plus November 2026 checks for citrus harvest/sale planning, chickpea scouting/weed management and mango soil/plant testing. They expire automatically and require crop-stage, district and current-source checks. Other source claims and all new guides remain reference-only for local review.

## Soil and advice rules

Soil texture and soil problems are separate. The taxonomy distinguishes sand, loamy sand, sandy loam, loam, silt loam, sandy/clay loams, clays and unknown texture. Salinity and sodicity are separate diagnostic axes and can occur with any texture; slight/moderate/strong are lab-reported labels, not inferred from appearance. Record drainage, waterlogging, irrigation-water quality, lab method, units, sampling depth and test date separately.

Each active recommendation requires region, crop, source, evidence grade, status, conditions and a validity window when time-sensitive. Global ECe thresholds are historical references tied to a stated method; they are not local yield promises, irrigation-water EC limits, or input rates. The database exposes gaps instead of inventing fertilizer, pesticide, livestock or calendar advice.

## Extend the knowledge base

1. Add a stable source ID and its provenance, geography, date, URL or local path, hash and review limits. For online research, add an attributed source-document summary and capture claims without treating them as active advice.
2. Add or update a crop/production-domain record with stable IDs and source links.
3. Keep extracted source text in `source_documents`; retain source-page labels and unresolved conflicts.
4. Put unverified observations in `source_claims` with `captured_unverified` status. Add an operational advice entry only after matching it to current regional evidence and conditions.
5. Add `farm_intelligence_guides` for every crop/domain and link them to purpose-specific `decision_playbooks` and `price_key_catalog` records. Keep advice reference-only until qualified local evidence supports operational status.
6. Store economic thresholds with sample method, stage, source region, required economic inputs and local-validation status; do not average competing methods.
7. Preserve original assertions in `source_claims`, then use `plan_lessons` for independently checked transferable rules and claims that cannot be reused.
8. Rebuild SQLite and update the source register before sharing the new version.

Use `quarantined` only as an operational use-control state for unsafe or materially unreliable claims. It never means the source or its text is deleted.
