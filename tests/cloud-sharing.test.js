const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const migration = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', '202612040001_shared_farms.sql'), 'utf8');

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
