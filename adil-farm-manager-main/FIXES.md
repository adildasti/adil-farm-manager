# Adil Farm Manager - fixes applied

Scope: everything from the audit EXCEPT the Security & Legal block (login/app lock, AI key handling, market scraping,
plaintext backups, XSS review, privacy policy / Play data-safety). Those are untouched on purpose.

Verify: `npm ci && npm test` (19 unit/integration tests) and `npm run test:e2e` (15 checks inside the loaded app).

## Logic
- Season label was derived from the parity of the year and then frozen at first run. Now Kharif = Apr-Sep, Rabi = Oct-Mar
  (labelled by sowing year), recomputed on every launch. Settings > Season Label: blank = automatic (saving Settings used to
  freeze the shown value as a permanent override).
- uid() collided inside loops (45 of 200 runs at 1,000 IDs). Now counter + crypto random: 50,000 IDs, zero repeats.
- Owner/partner % clamped to 0-100 on every save path; editing an activity now validates amount; negative amounts rejected;
  0% no longer turns into 50% in the share/settlement previews; settlement and cycle-cost amounts must be > 0.
- Field and crop names must be unique (case/space-insensitive). A field that records still use cannot be deleted (rename it).
- Khata migration no longer merges a lender and a borrower who share a name into one balance. Flat/simple interest with no
  stated tenure is accrued daily instead of assuming 12 months; receivable flat interest now uses its period like loans do.
- Per-acre cost/yield/profit are optional: blank stays blank ("-"), 0 is allowed, nothing is invented (was 25,000 / 7 / 20,000).
- Settlement list no longer silently stops at 30 items ("Show all N").
- Currency label follows Settings (fmtRs); digits are stable (en-US) instead of device-locale.
- soilBadge no longer crashes the Fields page on a record with no soil value.

## Data safety
- Backup now includes the Crop Tracker and Settings (API keys deliberately excluded) and restores them. Backup version 5.
- Import validates structure, takes an automatic safety copy first, and Backup settings has "Undo last import".
- localStorage mirror is written on every save, so a session without IndexedDB can no longer fork from stale data; a newer
  mirror is adopted on next start (the older DB copy is kept as `recovery-before-mirror-adopt`). Oversized state removes the
  mirror rather than leaving a stale one.
- Crop Tracker save failures now warn instead of failing silently.
- Every delete on the farm-ledger side is now in the audit trail (Khata already logged its own); window raised 500 -> 1,500.
- Uncaught errors are kept in a local error log (Backup settings > Copy error log). Nothing is sent anywhere.
- Android: allowBackup=false.

## Release
- versionCode/versionName come from package.json (+ CI run number); was hard-coded 1 / "1.0".
- CI: runs tests, uses `npm ci`, and builds unsigned APKs cleanly when signing secrets are absent (signed steps are skipped).
- Service-worker cache bumped to v9 so installed copies pick up these changes.

## Not done (and why)
- Records still link to fields/crops by name (now guarded, not converted to IDs - needs a data migration with real data to test on).
- Single partner only; payments are still lump-sum, not allocated per item.
- No accounts / cloud sync (needs a backend project; login was out of scope).
- ~100 hard-coded "Rs" labels remain in forms and market screens; stored money unit token is still 'Rs'.
- Agronomy calendars, thresholds and market defaults are South-Punjab specific.
- app.js is still one 10k-line file; minifyEnabled left off (no benefit for web assets, nonzero risk).
- Existing data is not rewritten: fields already holding the old injected defaults, Khata parties already merged by name,
  duplicate IDs already saved, and a frozen season override in Settings need a manual look.
- Not built/run on an Android device here (gradle and CI changes are untested against the SDK / GitHub).
