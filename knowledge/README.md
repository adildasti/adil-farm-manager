# Villicus in-house knowledge

`crop-intelligence-database/villicus-crop-knowledge.json` is the single editable source for crop and farm-enterprise intelligence. It contains the 34 crop identities, 8 production domains, source-linked guides, region-aware playbooks and thresholds, plan lessons, input/output price keys, and the imported legacy calendar templates. All 33 named crop species have crop-stage guides; the unresolved oilseed placeholder remains unscheduled until its species is known.

The app derives its runtime catalog from that JSON with `node scripts/build-knowledge-runtime.js`. `farm-knowledge-data.js` is a generated browser bundle; do not edit it directly. `npm run build` regenerates the bundle and packages the canonical JSON for offline source search. SQLite remains a derived database for analysis and AI retrieval, not a second edit point.

Calendar templates imported from the supplied app are marked reference-only and South Punjab scoped. They keep existing cycle planning useful while the evidence-based guide, current dated advisories, farm field profile, and entered market prices provide the decision context. No template invents local rates or turns an Indian threshold into a South Punjab spray trigger.

To add or revise guidance, edit the canonical JSON, update the relevant source records and links, rebuild SQLite with `python build_database.py`, and rebuild the app with `npm run build`.
