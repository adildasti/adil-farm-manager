# Supabase operations

Villicus stores shared farm operations in a versioned snapshot and stores bank, Khata, and personal-expense records in a separate per-member private snapshot. A member can read and write only their own private finance records. Owners manage membership; editors can write shared farm data; viewers are read-only for shared data but can maintain their own private finance. Client applications use only the project's public publishable key. Never put a Supabase secret or `service_role` key in the app, repository, or browser.

## Migration workflow

Migrations are ordered SQL files under `supabase/migrations/`. Treat an applied migration as immutable: make a new timestamped migration for every later schema or policy change. Test against a separate staging Supabase project before production. Do not configure production credentials in pull-request CI.

Install the Supabase CLI using its official installation instructions, then from the repository root:

```powershell
supabase login
supabase link --project-ref YOUR_STAGING_PROJECT_REF
supabase migration list --linked
supabase db push --dry-run
supabase db push
```

Inspect the planned migration list before applying it. Run the verification SQL below and test sign-in, farm selection, invitations, viewer/editor access, sync conflicts, and restore on staging. Only then link the production project and repeat the migration-list review, dry run, apply, and verification.

### Projects where SQL Editor was used

Running a file in Supabase SQL Editor does not necessarily register that migration in the CLI migration history. First verify the database schema and policies. For each migration that is already completely applied but absent from `supabase migration list --linked`, mark only that exact version as applied:

```powershell
supabase migration repair --status applied 202611210001 --linked
supabase migration repair --status applied 202612040001 --linked
supabase migration repair --status applied 202612040002 --linked
supabase migration repair --status applied 202612040003 --linked
supabase migration repair --status applied 202612040004 --linked
```

Use the repair command for `202612040002`, `202612040003`, or `202612040004` only after verifying that each complete migration ran successfully. Do not mark a partially applied or unverified migration as applied. Then run `supabase migration list --linked` and `supabase db push --dry-run` again before applying anything.

The current migration sequence is:

1. `202611210001_farm_snapshots.sql` — legacy per-user snapshots and revision-checked writes.
2. `202612040001_shared_farms.sql` — farm workspaces, membership, invitations, and migration of legacy snapshots. It preserves `farm_snapshots`.
3. `202612040002_farm_access_and_recovery.sql` — owner/editor/viewer authorization, member administration, activity records, and up to 20 cloud snapshot versions per farm (current plus up to 19 previous versions).
4. `202612040003_private_finance.sql` — per-member private bank, Khata, Personal Expenses, and financial audit records; migrates the latest existing shared financial records to the current owner and removes them from current and recoverable shared snapshots.
5. `202612040004_personal_expense_categories.sql` — saves each member's editable Personal Expenses categories in private finance state and strips category settings from shared snapshots.

Do not delete `farm_snapshots` as part of normal rollout. Back up the project before production migrations and keep the SQL Editor output or CLI logs with the release record. If a migration fails, stop, preserve the error, inspect which statements completed, and prepare a forward-fix migration; do not blindly rerun partial SQL.

## Verify the deployed schema and migration

After applying migrations, run in Supabase SQL Editor:

```sql
select
  to_regclass('public.farm_snapshots') as legacy_snapshots,
  to_regclass('public.farm_workspaces') as farms,
  to_regclass('public.farm_workspace_members') as memberships,
  to_regclass('public.farm_workspace_snapshots') as farm_snapshots,
  to_regclass('public.farm_workspace_snapshot_history') as recovery_history,
  to_regclass('public.farm_workspace_activity') as membership_activity,
  to_regclass('public.farm_workspace_private_finance') as private_finance;

select role, count(*) as members
  from public.farm_workspace_members
 group by role
 order by role;

select
  (select count(*) from public.farm_snapshots) as legacy_snapshot_count,
  (select count(*) from public.farm_workspace_snapshots) as farm_snapshot_count,
  (select count(*) from public.farm_workspace_members where role = 'owner') as owner_count;

select tablename, rowsecurity
  from pg_tables
 where schemaname = 'public'
   and tablename in (
     'farm_workspaces', 'farm_workspace_members', 'farm_workspace_snapshots',
     'farm_workspace_invites', 'farm_workspace_snapshot_history',
     'farm_workspace_activity', 'farm_workspace_private_finance'
   )
 order by tablename;
```

Every expected table should exist and have row-level security enabled. Existing legacy snapshots should have corresponding owner memberships and farm snapshots. Test role enforcement with separate owner, editor, and viewer accounts; never test authorization by disabling RLS.

## Access and recovery behavior

- New invitations default to `viewer`. Owners may explicitly invite an `editor`; both roles can read shared farm data, and editors can change it.
- Existing `member` accounts are migrated to `editor` to preserve their current access. Owners can change a partner to viewer/editor, remove them, transfer ownership, or delete the farm. Non-owner members can leave.
- Bank accounts, bank transactions/balances, Khata, Personal Expenses, category settings, and their audit records are private to each member, regardless of role. The current shared financial records are migrated to the farm owner; other members start with blank registers and can maintain their own records. Private data is returned only by authenticated member-scoped functions and is never included in the shared snapshot or its recovery history.
- Shared farm activities, partner settlements, and other operational records remain visible according to the member's farm role. Only financial records in the dedicated private registers are isolated.
- On each successful changed snapshot write, the previous version is archived with the acting account, timestamp, and changed top-level sections. The current snapshot plus up to 19 prior versions are available. An owner or editor can restore a prior version; the replaced current snapshot is retained as a new recoverable version.
- History is not an immutable audit log of individual field edits. It stores previous shared farm snapshots; private bank/Khata audit records are stored per member and are not included. Membership actions have a separate activity log. Back up important farm records independently.

## Account and farm data deletion

There is no self-service account deletion in the app. A user can request deletion at **adildasti@gmail.com**. The project operator must verify the requester, coordinate ownership and retention before removing the Supabase Auth account, and confirm when processing is complete. Do not ask the user to email passwords, invitation codes, or API keys.

Before deleting an account, identify all farms the user owns. Transfer each farm to another existing member or delete the farm with the owner's explicit request; the database intentionally prevents deleting an account while it is still the farm's `created_by`. Removing a member or deleting a farm is irreversible for that member's cloud access. Farm deletion cascades to its shared snapshot, history, invitations, activity, and memberships. Account deletion removes the user's membership and legacy per-user snapshot according to the foreign-key rules; shared farm records remain with the farm after a transfer. Ask the user to export a backup before deletion if they want a copy. Also explain that exported device backups are not removed from their devices by cloud deletion.

The operator must complete the identity check and actual Supabase Auth deletion through a trusted administrative process in the Supabase dashboard. Never expose an admin/service-role credential to the client or ask the user to paste one into chat. Follow the retention and deletion commitments in the published privacy policy.

## Client configuration and release

The app's Supabase URL and publishable key are configured in `cloud-sync.js`. A publishable key is public; database security comes from authenticated functions and RLS. The client cannot apply schema changes. Apply and verify migrations before deploying a client that depends on them. Test the updated app with separate accounts on staging before inviting real partners in production.
