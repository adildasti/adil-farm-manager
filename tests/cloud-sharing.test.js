const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const migration = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', '202612040001_shared_farms.sql'), 'utf8');
const accessMigration = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', '202612040002_farm_access_and_recovery.sql'), 'utf8');
const privateFinanceMigration = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', '202612040003_private_finance.sql'), 'utf8');
const personalExpenseCategoriesMigration = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', '202612040004_personal_expense_categories.sql'), 'utf8');
const client = fs.readFileSync(path.join(__dirname, '..', 'cloud-sync.js'), 'utf8');
const settings = fs.readFileSync(path.join(__dirname, '..', 'settings.js'), 'utf8');
const appHtml = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const styles = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');

test('shared farm migration scopes workspace and snapshot reads to the authenticated member', () => {
  for (const table of ['farm_workspaces', 'farm_workspace_members', 'farm_workspace_snapshots', 'farm_workspace_invites']) {
    assert.match(migration, new RegExp(`alter table public\\.${table} enable row level security`));
  }
  assert.match(migration, /using \(user_id = auth\.uid\(\)\)/);
  assert.match(migration, /m\.farm_id = farm_workspace_snapshots\.farm_id and m\.user_id = auth\.uid\(\)/);
  assert.match(migration, /revoke all on public\.farm_workspaces, public\.farm_workspace_members,[\s\S]*from anon, authenticated/);
});

test('shared farm writes require membership and compare the current snapshot revision', () => {
  const save = migration.split('create or replace function public.save_farm_workspace_snapshot')[1].split('create or replace function public.create_farm_workspace_invite')[0];
  assert.match(save, /farm_id = p_farm_id and user_id = v_user/);
  assert.match(save, /p_expected_revision <> v_current\.revision/);
  assert.match(save, /pg_advisory_xact_lock/);
  assert.match(save, /update public\.farm_workspace_snapshots/);
});

test('shared farm invitations are email-bound when requested, one-use, expiring, and legacy snapshots are preserved', () => {
  const accept = migration.split('create or replace function public.accept_farm_workspace_invite')[1].split('create or replace function public.revoke_farm_workspace_invite')[0];
  assert.match(migration, /token_hash text not null check \(length\(token_hash\) = 64\)/);
  assert.match(migration, /expires_at timestamptz not null/);
  assert.match(accept, /accepted_at is null and revoked_at is null and expires_at > now\(\)/);
  assert.match(accept, /invited_email is null or invited_email = v_email/);
  assert.match(accept, /set accepted_by = v_user, accepted_at = now\(\)/);
  assert.match(migration, /insert into public\.farm_workspace_snapshots\(farm_id, revision, state, updated_at\)[\s\S]*from public\.farm_snapshots s/);
  assert.doesNotMatch(migration, /delete\s+from\s+public\.farm_snapshots/i);
});

test('access migration preserves existing editors and adds secure viewer and editor invitations', () => {
  assert.match(accessMigration, /update public\.farm_workspace_members\s+set role = 'editor'\s+where role = 'member'/i);
  assert.match(accessMigration, /check \(role in \('owner', 'editor', 'viewer'\)\)/);
  assert.match(accessMigration, /add column if not exists role text not null default 'viewer'/);
  assert.match(accessMigration, /where farm_id = p_farm_id and user_id = v_user and role in \('owner', 'editor'\)/);
  const accept = accessMigration.split('create or replace function public.accept_farm_workspace_invite')[1].split('create or replace function public.list_farm_workspace_members')[0];
  assert.match(accept, /values\(v_invite\.farm_id, v_user, v_invite\.role\)/);
  assert.match(accessMigration, /Only a farm owner can manage member access/);
  assert.match(accessMigration, /Only a farm owner can remove members/);
  assert.match(accessMigration, /create or replace function public\.save_farm_workspace_snapshot\(\s*p_farm_id uuid, p_state jsonb, p_expected_revision bigint\s*\)[\s\S]*'edit'/);
  assert.match(accessMigration, /create or replace function public\.create_farm_workspace_invite\(\s*p_farm_id uuid, p_token_hash text, p_invited_email text default null\s*\)[\s\S]*'viewer'/);
});

test('farm snapshot recovery is member-protected, bounded, attributed, and restorable', () => {
  assert.match(accessMigration, /create table if not exists public\.farm_workspace_snapshot_history/);
  assert.match(accessMigration, /alter table public\.farm_workspace_snapshot_history enable row level security/);
  assert.match(accessMigration, /alter table public\.farm_workspace_activity enable row level security/);
  assert.match(accessMigration, /insert into public\.farm_workspace_snapshot_history\([\s\S]*?farm_id, revision/);
  assert.match(accessMigration, /updated_by uuid references auth\.users/);
  assert.match(accessMigration, /limit 19/i);
  assert.match(accessMigration, /create or replace function public\.list_farm_workspace_history/);
  assert.match(accessMigration, /create or replace function public\.restore_farm_workspace_snapshot/);
  assert.match(accessMigration, /return public\.save_farm_workspace_snapshot\(p_farm_id, v_state, v_current\.revision, 'restore'\)/);
  assert.match(accessMigration, /create or replace function public\.list_farm_workspace_activity/);
  assert.match(accessMigration, /where farm_id = p_farm_id and user_id = v_user\s*\)\s*then\s*raise exception 'Farm membership required'/);
});

test('bank, Khata, and personal expenses are isolated per member from shared snapshots and history', () => {
  assert.match(privateFinanceMigration, /primary key \(farm_id, user_id\)/);
  assert.match(privateFinanceMigration, /alter table public\.farm_workspace_private_finance enable row level security/);
  assert.match(privateFinanceMigration, /where farm_id = p_farm_id and user_id = v_user/);
  assert.match(privateFinanceMigration, /farm_workspace_private_finance_state\(fs\.state\)/);
  assert.match(privateFinanceMigration, /update public\.farm_workspace_snapshots[\s\S]*farm_workspace_public_state\(state\)/);
  assert.match(privateFinanceMigration, /update public\.farm_workspace_snapshot_history[\s\S]*farm_workspace_public_state\(state\)/);
  assert.match(privateFinanceMigration, /before insert or update of state on public\.farm_workspace_snapshots/);
  assert.match(privateFinanceMigration, /before insert or update of state on public\.farm_workspace_snapshot_history/);
  assert.match(privateFinanceMigration, /save_farm_workspace_member_private_finance/);
  assert.match(accessMigration, /role in \('owner', 'editor'\)/);
  assert.match(client, /'bankAccounts','bankTransactions','bankReconciliations','khataParties','khataEntries','personalExpenses'/);
  assert.match(client, /get_farm_workspace_private_finance/);
  assert.match(client, /save_farm_workspace_member_private_finance/);
  assert.match(client, /membership\?\.role === 'viewer' && mode !== 'download'[\s\S]*savePrivateFinance/);
  assert.match(client, /farm:publicFarmCopy\(farm\)/);
});

test('personal-expense categories are persisted per member and stripped from shared state', () => {
  assert.match(client, /'personalExpenses','personalExpenseCategories'/);
  assert.match(personalExpenseCategoriesMigration, /'personalExpenseCategories'/);
  assert.match(personalExpenseCategoriesMigration, /personalExpenseCategories'\s*\]/);
  assert.match(personalExpenseCategoriesMigration, /farm_workspace_public_state\(state\)/);
});

test('cloud client defaults invitations to viewers and prevents viewer uploads', () => {
  assert.match(client, /value="viewer" selected>Viewer/);
  assert.match(client, /p_role:role/);
  assert.match(client, /membership\?\.role === 'viewer' && mode !== 'download'/);
  assert.match(client, /Last synced: \$\{lastSyncText\}/);
  assert.match(client, /cloudLastSyncedAt:new Date\(\)\.toISOString\(\)/);
  assert.match(client, /Keep Local as a New Farm/);
  assert.match(client, /saveConflictCopy/);
  assert.match(client, /list_farm_workspace_history/);
  assert.match(client, /restore_farm_workspace_snapshot/);
  assert.match(client, /Replace the shared farm with this device/);
});

test('cloud settings group farm administration and keep authentication controls state-aware', () => {
  assert.match(settings, /id="afm-cloud-auth-fields"/);
  assert.match(settings, /id="afm-cloud-sign-in"/);
  assert.match(client, /authFields\.hidden = signedIn/);
  assert.match(client, /data-cloud-section="farm-setup"/);
  assert.match(client, /data-cloud-section="invite"/);
  assert.match(client, /data-cloud-section="members"/);
  assert.match(settings, /never enter a Supabase admin or service-role key here/i);
  assert.match(styles, /\.cloud-section>summary/);
});

test('invitation joining stays visible and tolerates pasted whitespace or uppercase characters', () => {
  const joinField = client.indexOf('id="afm-cloud-join-code"');
  const createFarmDisclosure = client.indexOf('data-cloud-section="farm-setup"');
  assert.ok(joinField >= 0 && joinField < createFarmDisclosure, 'join code field should not be hidden inside the collapsed create-farm section');
  assert.match(client, /previousJoinCode[\s\S]*value="\$\{esc\(previousJoinCode\)\}"/);
  assert.match(client, /replace\(\/\\s\+\/g, ''\)\.toLowerCase\(\)/);
  assert.match(client, /Invitation codes are 64 characters/);
  assert.match(styles, /\.cloud-join-row>button\{flex:0 0 auto;width:auto\}/);
});

test('Data Sync leaves clear space below reset controls for the fixed bottom navigation', () => {
  assert.match(appHtml, /class="datasync-content"/);
  assert.match(appHtml, /class="datasync-danger-card"/);
  assert.match(styles, /\.datasync-content\{padding:0 12px calc\(110px \+ env\(safe-area-inset-bottom,0px\)\)\}/);
});

test('backend runbook documents staged, versioned migration and account deletion operations', () => {
  const readme = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'README.md'), 'utf8');
  const privacy = fs.readFileSync(path.join(__dirname, '..', 'docs', 'privacy-policy.html'), 'utf8');
  assert.match(readme, /supabase db push --dry-run/);
  assert.match(readme, /staging Supabase project/);
  assert.match(readme, /supabase migration repair/);
  assert.match(readme, /adildasti@gmail\.com/);
  assert.match(privacy, /mailto:adildasti@gmail\.com/);
  assert.match(privacy, /Owners must transfer ownership/);
});
