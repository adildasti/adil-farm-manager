# Farm Intelligence retrieval and display contract

The JSON and SQLite are designed to serve concise, useful guidance in the app. The app should query the parts of the database that fit the farmer's current decision instead of sending or rendering the whole corpus.

## Request context

Every request starts with:

- User intent: calendar, diagnosis, practice comparison, economics, or market.
- Stable crop or production-domain ID, farm region ID, and current date.

Collect additional fields only as needed: cultivar/species, crop stage, field and soil tests, texture, salinity/sodicity and drainage, irrigation-water test, observed weather, symptoms and sample method, pest counts/natural enemies, machinery/labor options, product grade, buyer, and prices. Missing context should narrow the advice or create a clear question for the farmer; it must not be filled with an invented input rate.

## Retrieval sequence

1. Retrieve the exact `farm_intelligence_guides` record and matching `decision_playbooks` for crop/domain, field constraint and decision stage.
2. Retrieve applicable `entries` only when the source, crop, region, stage and validity window match. Expired entries stay searchable but are excluded from current actions.
3. Retrieve relevant `source_claims`, `source_documents` and web summaries. Keep source date, geography, evidence, study method, limitations and known funding/conflict disclosure attached to the claim.
4. For a numeric pest threshold, retrieve its `economic_thresholds` record with source region, crop stage, sample unit and local-validation status. In Pakistan, the India records can appear only as clearly marked research comparisons until validated in the target region.
5. Resolve the selected action's `market_price_keys` through the existing Price Book mapping in `MARKET_PRICE_INTEGRATION.md`. Pass through quote date, currency, market, unit and freshness. No current price means no current profitability claim.
6. Render one concise action card with: what to inspect now; low-capital options first; higher-cost options and when they become relevant; why it matters; decision trigger; measure to record; stop/safety condition; regional evidence limit; local prices used; source citations.
7. Save farmer observations and results by field/season so future guidance can use farm evidence without erasing the original research source.

## Evidence ranking and conflict handling

Prefer a current local source that matches district, crop, variety, season and stage. Next use well-described local or multi-location research, then nearby agroecological research as a pilot candidate, then global methods with explicit transfer limits. Public or commercial status alone does not prove accuracy or bias. Record the named sponsor/funder and author conflict when disclosed; if not disclosed, say unknown. Do not promote a company's seed, fertilizer, pesticide, biological product or machine on a single company source. Preserve disagreements instead of selecting an average.

`reference_only` and `reference_only_local_validation_required` are never operational action statuses. `reviewed_reference` means the source summary was checked, not that the recommendation is locally approved. Current date alone cannot make an entry valid; the geographic and field conditions still must match.

## Pest and disease display rules

- Scouting/diagnosis is the first action. Display counts with the sample denominator and repeat interval.
- A numeric ETL may be used only when its region, pest, crop, stage, cultivar and sampling method match a validated local record. The current price may change the economic calculation, but price alone cannot recalculate a population threshold without local damage and control-efficacy data.
- On a threshold card, show the number and unit with its denominator, sample date, crop stage, source geography/date and validation status. Label each imported threshold as a research comparison. If sources conflict, display their separate methods and values; do not average them or show an “above threshold” state unless a locally validated threshold and matching scout record exist.
- When a local economic calculation is supported, use `economic_threshold_model` and save the current Market Prices history snapshot with the damage, efficacy, sampling and crop-stage inputs. If any essential biological input is missing, provide the scout method and next review step rather than an inferred trigger.
- Below a valid threshold, “continue monitoring/no treatment” is a useful result. Do not fill cards with routine sprays.
- Symptoms may be fungal, bacterial, viral, pest-related, water-related, salt-related or nutritional. Avoid a named cure until diagnosis supports it.
- The lower-cost prevention ladder may include healthy seed/planting material, sanitation, rotation, drainage, moisture management, crop-stage scouting, natural-enemy conservation and tested biological agents. Biological inputs are not universally effective; strain, product viability, storage and local conditions matter.
- A pesticide action requires current local registration and label, PPE, resistance management, pollinator/beneficial-insect safeguards, preharvest interval and buyer-residue requirements.

## Cost-aware practice options

For any expensive tool or input, display choices in order: do not act/monitor when safe; manual or existing-tool option; borrowed/shared tool; custom hire; small trial; ownership only when utilization and payback justify it. A specialized seeder or precision system may be appropriate, but database presence must not make it the default. Compare establishment, labor, fuel, weeds, water, yield, quality, operating window and finance cost on the same field and season.

For a promising technique from another region, show its original source location and the local conditions to test. The India Punjab surface-seeding option, for example, belongs in a pilot comparison only where residue, harvest moisture, level, labor, seed contact, weeds and water fit. Its historical Indian currency costs are never forecast prices.

## Calendar and memory

Calendar dates are generated at runtime from a valid local advisory, current field stage, observed weather and forecast issue time. A historical plan or recurring rule is not a current date. For every plan/advisory retain the source text and version so the user can inspect what changed. Historical prices, plans and field results remain useful memory, but are visibly different from current conditions.
