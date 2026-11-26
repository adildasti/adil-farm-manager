# Farm ERP Re-Architecture

This copy preserves the original app and starts the consolidation into one workflow-first farm operating system.

## Product Backbone

Farm -> Fields -> Seasons -> Crop Cycles -> Operations -> Costs -> Yield -> Settlement -> Profitability

## Top-Level Navigation

- Dashboard: urgent alerts, today operations, active crops, financial snapshot, and weather risk.
- Operations: unified activity entry, ledger, crop cycles, tasks, harvest execution, and season planning.
- Finance: ledger-derived revenue/costs, cashflow, receivables, liabilities, settlements, and profitability.
- Intelligence: weather risk, market prices, crop calendar, reports, and recommendations.
- Administration: fields, master data, inventory, tubewells, data sync, and settings.

## Single Sources Of Truth

- `S.fields`: field structure and acreage.
- `S.cycles`: crop-cycle lifecycle by season and field.
- `S.activities`: unified operational and financial event log.
- `S.harvestLogs` / `S.harvestDist`: harvest capture and distribution until migrated into activity-linked harvest batches.
- `ENGINE.state`, market cache, and weather data: derived intelligence only.

## Consolidation Rules

- New operational work should enter through Add Activity.
- Cycle costs and weather actions should remain ledger-derived views, not separate write systems.
- Planning data is projection/template data; activity data is operational truth.
- Low-frequency setup belongs in Administration, not Dashboard.
- Intelligence should surface recommendations and risk, not become another dashboard.

## Implementation Phases

1. Cleanup: rename routes and reduce dashboard surface.
2. Consolidation: keep old pages available but group them under five ERP workspaces.
3. Navigation: replace feature-first nav with Dashboard, Operations, Finance, Intelligence, Administration.
4. Workflow: continue moving writes into the unified activity engine.
5. Design system: extract repeated inline layout into shared CSS components.
6. Premium polish: reduce visible density, standardize headers, and improve empty states.
7. Intelligence refinement: show high-confidence risks on Dashboard and keep deep analysis under Intelligence.
