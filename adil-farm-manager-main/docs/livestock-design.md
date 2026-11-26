# Livestock module: design notes (Step 1)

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
- Livestock keeps its own books. It is not posted into `S.activities`: that ledger splits every money
  row between owner and partners by default. A bridge needs a decision on whether livestock is
  owner-only or shared.
- Everything lives in the one farm record, so backup, restore and cloud snapshots already include it.
  If daily records grow large, move events to a second IndexedDB store (needs a DB version bump and
  backup/sync changes together).
- The module records what was done and never recommends a drug, dose or treatment. A withdrawal date can
  be recorded from the label or vet and raises a warning until it passes.
- Phase boundaries in `CLASSES[...].agePhases` and `adaptDays` are structural defaults, not sourced
  advice. Step 2 replaces them with sourced stage data in the knowledge base.
- Results of an open group stay blank until the user enters an estimated value per remaining head.
- Feed and health records without a cost are counted and flagged, never treated as zero silently.

## Roadmap
1. (done) Data model, events, groups and animals, per-group results, close-out.
2. Anchored lifecycle stages from the knowledge base -> dated tasks and reminders.
3. Livestock weather layer (heat load from temperature and humidity, cold nights, monsoon).
4. Buy / sell / breed calculators and seller-claim verification checks.
5. Crop climate-window engine (cached climatology, stage sensitivity, sowing windows).

## Tests
- `tests/livestock.test.js`: core logic (counts, P&L, growth, due dates, validation, delete/edit safety).
- `tests/e2e/livestock.e2e.js`: drives the real screens in jsdom, including persistence checks.
