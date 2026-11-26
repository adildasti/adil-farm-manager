# Local Market Prices integration contract

Dataset version 0.14.0 defines how advisory economics read from the integrated Villicus Local Market / Price Book. Prices are still entered by the farmer; the app does not retrieve a live market feed.

## Existing app interface inspected

In [`price-book.js`](../price-book.js), `MARKET_INTEL.getKnowledgeQuote(price_key)` resolves an exact stable catalog key to an app item and returns the current selected market profile's quote. Commodity and input display helpers remain available as `getPrice(app_item_id)` and `getInput(app_item_id)`. Price records are stored by a profile key derived from country, selected market area, knowledge region, and currency at `S.priceBook.profiles[market_profile_key].items[app_item_id]`; each item retains dated history.

```json
{
  "price": null,
  "unit": "original price-book unit string",
  "currency": "configured ISO code",
  "marketCountry": "selected country",
  "marketRegion": "selected market area",
  "knowledgeRegionId": "selected evidence region",
  "marketProfileKey": "stable key for the selected country, market area, evidence region, and currency",
  "currencyMismatch": false,
  "trend": "up|down|flat",
  "delta": null,
  "note": "free-text note",
  "date": "YYYY-MM-DD or null",
  "ageDays": null,
  "stale": true,
  "status": "current|stale|missing|currency_mismatch",
  "priceKeyId": "catalog price key",
  "itemId": "resolved app item"
}
```

Currency comes from `FARM_SETTINGS.get().currency`; it is also returned with structured market country, market area, and knowledge-region fields. The module marks a price stale after 14 days. It is manual, has no feed in its `refresh()` function, and does not yet collect source class, confidence, normalized units, or a stable price-history snapshot ID. Its unit strings are not a normalized measurement system. The app and data adapter must preserve the original unit and explicitly normalize it before calculation. Quotes from other profiles are never silently reused in a forecast.

The migration retains old unscoped `S.priceBook.items` and legacy mandi overrides in `S.priceBook.profiles.__legacy_unscoped__`. They remain in backup history for review but are excluded from current lookups until the farmer enters a quote for the selected profile.

## Stable package keys

The version 0.14.0 catalog contains 103 stable keys in `price_key_catalog`. Crop output keys use `output.crop.<crop_id>`; seed/planting stock uses `input.seed.<crop_id>`. Shared keys cover DAP, urea, potash, Rhizobium, gypsum, compost/manure, water, diesel, electricity, labor, machinery hire/ownership, IPM traps/biocontrol, legal crop protection, harvest, curing, storage, packaging, transport, market fees, land and finance. Livestock keys cover feed, veterinary services and bedding. Production-domain outputs use `output.domain.<domain_id>`.

Use existing built-in app IDs only where product and unit match:

| Package key | Current Price Book ID | Match rule |
|---|---|---|
| `output.crop.wheat` | `wheat` | Match grain grade and unit |
| `output.crop.mungbean` | `mung` | Match mungbean product and sale unit |
| `output.crop.rice` | `basmati_1509` conditionally | Only exact Basmati 1509 paddy; otherwise create a custom commodity |
| `output.crop.cotton` | `cotton` | Match phutti/grade and unit |
| `output.crop.maize` | `maize` | Match grain/forage product; use separate custom item for other forms |
| `output.crop.onion` | `onion` | Match grade and unit |
| DAP, urea, SOP, MOP | `dap`, `urea`, `sop`, `mop` | Match formulation and bag/mass basis |
| Rhizobium | `rhizobium` | Record pack size and quantity of seed treated |
| Diesel, labor day, tractor hour | `diesel`, `labour_day`, `tractor_hour` | Tractor-hour key applies only to an hourly quote |

Canola, mustard and linseed commodity IDs also exist in the Price Book. Other crop grades, seed lots, fertilizers, test services, chemicals, bioinputs, machinery services, animal feed and animal outputs need distinct custom items. Do not map a similarly named or branded input unless its formulation is the same. The complete, versioned mappings live in JSON; do not make the table above the source of truth.
The version 0.14.0 saltland guide also links `input.seedling.salt_tolerant_tree` and `output.landuse.fuelwood` as custom quote items. Record exact species/provenance, delivered seedling unit, wood grade/moisture, weight or bundle unit, buyer and transport separately; these are not built-in market items and must never receive historical study values.

## Runtime contract

1. The selected playbook/guide supplies the price keys needed for that decision. Request only those prices and the exact item specification.
2. Read currency from farm settings. Store the configured ISO currency separately from the unit, even if the entered unit string contains a currency abbreviation.
3. A price record must carry: package `price_key`, app item ID, amount, currency, original and normalized unit, market/location, observation date, note/source class, confidence and stale status.
4. If item, product, grade or unit do not match, request a custom item. Convert units only with a verified conversion and record the conversion basis.
5. Missing or stale quotes are displayed as missing/stale. Never silently use a historic input cost in today's feasibility or forecast.
6. Snapshot every quote used in a plan or forecast, including price key, app item, amount, currency, original unit, market profile, observation date, and stale status. This lets the farmer review a result after prices change.
7. Calculate crop revenue by saleable grade after deductions. Compare alternatives with a partial budget against the farm's baseline. Show gross margin separately from land, finance, machinery and opportunity costs. Allow conservative, base and favorable scenarios.

Example adapter response (values intentionally left empty):

```json
{
  "price_key": "input.fertilizer.urea",
  "app_item_id": "urea",
  "value": null,
  "currency": "ISO-4217 code from farm settings",
  "original_unit": "verbatim Price Book unit",
  "normalized_unit": null,
  "market_location": null,
  "observed_on": null,
  "source_type": "unknown",
  "source_note": null,
  "confidence": "unknown",
  "stale": true,
  "history_snapshot_id": null
}
```

## Remaining limits

The app has exact-key price lookup, market-profile isolation, and linked crop-season cost and revenue calculations. Price entry is manual. A quote's free-text note is not a dependable source or confidence field, custom units are not automatically normalized, and not every knowledge price key has a built-in price-book item. Create a distinct custom item for unmatched products and only use current quotes with matching product, grade, market profile, and unit. Forecast consumers should persist the quote snapshot they used; historical/static prices in the knowledge package are never current price defaults.
