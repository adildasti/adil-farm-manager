# Livestock module: implementation notes

## Model
Class -> Group -> Animal (optional)
- Class: goat, sheep, calf, dairy, poultry. Defined in `livestock-core.js` (`CLASSES`).
- Group: one batch, herd or flock. It is the cost and management unit. Tracking mode per group:
  `headcount` (poultry), `sampled` (fattening batches, sampled weights), `individual` (milkers, breeders).
- Animal: tag, sex, breed, birth date (exact or estimated), mother link. Only in `individual` groups.

## Source of truth
`S.livestock.events` is the only record of counts, money and history. Animal status and group are
caches that `rebuild()` recomputes from events after every change. Active animals therefore always
match the event-derived head count (asserted in tests).

## Decisions worth knowing
- Livestock keeps its own books and is not posted into `S.activities`. Groups default to owner-only;
  optional partner percentages can be assigned to each group, with the owner retaining the remainder.
  Every new money entry snapshots that split, so a later group-share change does not rewrite prior
  entries. Older livestock entries without a split remain owner-only. These allocations are accounting
  attribution, not partner payments or settlements.
- Everything lives in the one farm record, so backup, restore and cloud snapshots already include it.
  If daily records grow large, move events to a second IndexedDB store (needs a DB version bump and
  backup/sync changes together).
- The module records what was done and never recommends a drug, dose or treatment. A withdrawal date can
  be recorded from the label or vet and raises a warning until it passes.
- Phase boundaries in `CLASSES[...].agePhases` and `adaptDays` remain structural defaults, not sourced
  advice. Farmer-facing stage checks come from the versioned knowledge database.
- Results of an open group stay blank until the user enters an estimated value per remaining head.
- Feed and health records without a cost are counted and flagged, never treated as zero silently.
- Group age is left unknown when mixed entries, unknown arrival ages, or count-only removals make a
  single average misleading. Transfer validation prevents moving an animal into another species group.
- Seller claims can be captured as a non-financial `purchasecheck` event. It stores observed age/weight,
  milking evidence, pregnancy verification and quarantine notes; it never changes headcount or profit.

## Dated guidance and decisions

- `livestock_lifecycle_templates` in the canonical JSON is the source for 12 event, recurring and
  confirmed-pregnancy schedules (38 task templates). The app converts arrivals, births, confirmed
  pregnancy windows and group review dates into stable tasks in the shared Calendar/Tasks screen.
- Weekly reminders use the group's stable start date, so opening the screen again tomorrow does not
  shift the plan and create duplicates. Tasks retain source links, can be corrected by the farmer, and
  keep their schedule IDs when edited. Closing a group skips its pending reminders; reopening restores
  those reminders.
- Pregnancy displays a breed-specific expected range rather than presenting the range midpoint as an
  exact due date. Newborn tasks attach to offspring; post-calving tasks attach to the dam.
- Livestock weather checks read the app's cached forecast. A THI screen is limited to cattle and carries
  its productive-US-dairy transfer caveat; buffalo uses visible heat signs from NDDB guidance. High-heat,
  newborn cold-night and wet-housing messages are inspection prompts only. They do not diagnose disease
  or generate medicine, vaccine or ration instructions.
- Calf, goat and sheep group pages can calculate the daily gain needed to reach a dated target weight.
  A gross value appears only for a fresh Market Prices quote entered per kilogram. It excludes future
  feed, transport, commission, shrink, health cost and mortality, so it is not a profit or sell/keep
  recommendation by itself.
- Liveweight groups also have a saved reverse buy/feed plan: target weight and date produce a required
  feeding duration and latest buy date; itemized, farmer-entered as-fed quantities use exact Market
  Prices keys for feed ingredients. A missing quote blocks that feed budget instead of counting it as
  zero. The planner can include purchase price, optional running costs, user-set loss assumptions, and
  a target-gross scenario. Overrides are scenario-only and do not modify Market Prices.
- Sell-or-keep compares sale now with a user-selected holding period using a recent group weight,
  observed or entered daily gain, priced feed, and current or scenario-only future sale price. It
  excludes sunk purchase cost and does not include finance charges, changing health/grade, market
  volatility, or a mortality forecast. A blank loss input is a 0% scenario assumption, not a claim that
  losses will not occur.
- The climate timing page can compare exact source-trial sow dates for a crop/region profile that
  defines a staged hazard rule. It reports ERA5-Land historical exposure frequency, model-by-model
  CMIP6 near-future direction, and a separate short forecast check when a candidate sow date is inside
  the app's cached forecast. It does not treat projected climate years as weather forecasts.

## Remaining work

- Climate sowing-window coverage is deliberately narrow: the first source-backed profile is South
  Punjab wheat using a single Bahawalpur trial and a reported-temperature exposure marker. Other crops
  and regions need their own sourced stage sensitivities and tested sowing records before the app can
  rank their dates. The 32°C marker is not an injury threshold, and neither historical frequency nor
  CMIP6 model agreement is a yield-loss probability. The seven-day weather forecast applies only to
  dates inside that forecast horizon.
- Buy/feed and sell-or-keep financial scenarios currently cover calf, goat and sheep liveweight
  enterprises. They need current local purchase, sale and feed quotes, farmer-entered feed quantities,
  and measured gain. Dairy and poultry need production-specific marginal-feed and break-even scenarios
  rather than a liveweight formula.
- Livestock ownership allocations do not create a cash movement or settlement entry and do not merge
  books with crop partners. A future settlement workflow would need explicit payment records.
- Daily livestock records still live inside the farm snapshot. If event history becomes large, move
  high-volume rows to another IndexedDB object store and update backup/restore/sync together.

## Tests
- `tests/livestock.test.js`: core logic (counts, P&L, growth, due dates, validation, delete/edit safety).
- `tests/livestock-intelligence.test.js`: data-driven task scheduling, pregnancy windows, weather cues,
  Market Prices quote gating, weight-target math, buy/feed budgeting and sell-or-keep scenarios.
- `tests/e2e/livestock.e2e.js`: drives the real screens in jsdom, including persistence checks.
