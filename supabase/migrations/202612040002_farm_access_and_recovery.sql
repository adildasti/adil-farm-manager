-- Add least-privilege farm roles, membership administration, and recoverable
-- snapshot history. Existing members retain their current edit access.
begin;

alter table public.farm_workspace_members
  drop constraint if exists farm_workspace_members_role_check;
update public.farm_workspace_members
   set role = 'editor'
 where role = 'member';
alter table public.farm_workspace_members
  add constraint farm_workspace_members_role_check
  check (role in ('owner', 'editor', 'viewer'));

alter table public.farm_workspace_invites
  add column if not exists role text not null default 'viewer';
alter table public.farm_workspace_invites
  drop constraint if exists farm_workspace_invites_role_check;
alter table public.farm_workspace_invites
  add constraint farm_workspace_invites_role_check
  check (role in ('editor', 'viewer'));

alter table public.farm_workspace_snapshots
  add column if not exists updated_by uuid references auth.users(id) on delete set null;
alter table public.farm_workspace_snapshots
  add column if not exists change_kind text not null default 'migrated';
alter table public.farm_workspace_snapshots
  add column if not exists changed_sections text[] not null default array['legacy']::text[];
alter table public.farm_workspace_snapshots
  drop constraint if exists farm_workspace_snapshots_change_kind_check;
alter table public.farm_workspace_snapshots
  add constraint farm_workspace_snapshots_change_kind_check
  check (change_kind in ('created', 'edit', 'restore', 'migrated'));

update public.farm_workspace_snapshots fs
   set updated_by = coalesce(fs.updated_by, owner_member.user_id)
  from (
    select farm_id, user_id
      from public.farm_workspace_members
     where role = 'owner'
  ) owner_member
 where fs.farm_id = owner_member.farm_id;

create table if not exists public.farm_workspace_snapshot_history (
  farm_id uuid not null references public.farm_workspaces(id) on delete cascade,
  revision bigint not null check (revision > 0),
  state jsonb not null check (jsonb_typeof(state) = 'object'),
  updated_at timestamptz not null,
  updated_by uuid references auth.users(id) on delete set null,
  change_kind text not null check (change_kind in ('created', 'edit', 'restore', 'migrated')),
  changed_sections text[] not null default '{}'::text[],
  primary key (farm_id, revision)
);

create table if not exists public.farm_workspace_activity (
  id bigint generated always as identity primary key,
  farm_id uuid not null references public.farm_workspaces(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  event_type text not null check (event_type in (
    'invite_created', 'member_joined', 'role_changed', 'member_removed',
    'member_left', 'ownership_transferred'
  )),
  target_user_id uuid references auth.users(id) on delete set null,
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  created_at timestamptz not null default now()
);

create index if not exists farm_workspace_history_recent_idx
  on public.farm_workspace_snapshot_history(farm_id, revision desc);
create index if not exists farm_workspace_activity_recent_idx
  on public.farm_workspace_activity(farm_id, id desc);

alter table public.farm_workspace_snapshot_history enable row level security;
alter table public.farm_workspace_activity enable row level security;
revoke all on public.farm_workspace_snapshot_history, public.farm_workspace_activity
  from anon, authenticated;

create or replace function public.create_farm_workspace(p_name text, p_state jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_farm uuid;
begin
  if v_user is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if p_name is null or length(btrim(p_name)) not between 1 and 120 then
    raise exception 'Farm name must contain 1 to 120 characters' using errcode = '22023';
  end if;
  if p_state is null or jsonb_typeof(p_state) <> 'object' or pg_column_size(p_state) > 25000000 then
    raise exception 'Farm snapshot must be an object no larger than 25 MB' using errcode = '22023';
  end if;
  if p_state ? 'farm' and jsonb_typeof(p_state->'farm') <> 'object' then
    raise exception 'Farm snapshot data must be an object' using errcode = '22023';
  end if;

  insert into public.farm_workspaces(name, created_by)
    values(btrim(p_name), v_user) returning id into v_farm;
  insert into public.farm_workspace_members(farm_id, user_id, role)
    values(v_farm, v_user, 'owner');
  insert into public.farm_workspace_snapshots(
    farm_id, revision, state, updated_by, change_kind, changed_sections
  ) values(v_farm, 1, p_state, v_user, 'created', array['farm setup']::text[]);
  return jsonb_build_object('farm_id', v_farm, 'revision', 1);
end;
$$;

create or replace function public.save_farm_workspace_snapshot(
  p_farm_id uuid,
  p_state jsonb,
  p_expected_revision bigint,
  p_change_kind text
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_current public.farm_workspace_snapshots%rowtype;
  v_changed_sections text[];
  v_old_farm jsonb;
  v_new_farm jsonb;
begin
  if v_user is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if p_state is null or jsonb_typeof(p_state) <> 'object' or pg_column_size(p_state) > 25000000 then
    raise exception 'Farm snapshot must be an object no larger than 25 MB' using errcode = '22023';
  end if;
  if p_state ? 'farm' and jsonb_typeof(p_state->'farm') <> 'object' then
    raise exception 'Farm snapshot data must be an object' using errcode = '22023';
  end if;
  if p_change_kind is null or p_change_kind not in ('edit', 'restore') then
    raise exception 'Invalid farm snapshot change kind' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.farm_workspace_members
    where farm_id = p_farm_id and user_id = v_user and role in ('owner', 'editor')
  ) then
    raise exception 'Editor access to this farm is required' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_farm_id::text, 0));
  select * into v_current
    from public.farm_workspace_snapshots
    where farm_id = p_farm_id
    for update;
  if not found then
    raise exception 'Farm snapshot not found' using errcode = 'P0002';
  end if;
  if p_expected_revision is null or p_expected_revision <> v_current.revision then
    return jsonb_build_object('status', 'conflict', 'revision', v_current.revision);
  end if;
  if v_current.state = p_state then
    return jsonb_build_object(
      'status', 'saved',
      'revision', v_current.revision,
      'updated_at', v_current.updated_at
    );
  end if;

  v_old_farm := case when v_current.state ? 'farm' then v_current.state->'farm' else v_current.state end;
  v_new_farm := case when p_state ? 'farm' then p_state->'farm' else p_state end;
  select coalesce(array_agg(changed.key order by changed.key), '{}'::text[])
    into v_changed_sections
    from (
      select farm_keys.key
        from (
          select jsonb_object_keys(v_old_farm) as key
          union
          select jsonb_object_keys(v_new_farm) as key
        ) farm_keys
       where (v_old_farm -> (farm_keys.key)) is distinct from (v_new_farm -> (farm_keys.key))
    ) changed;
  if v_current.state->'settings' is distinct from p_state->'settings' then
    v_changed_sections := array_append(v_changed_sections, 'settings');
  end if;
  if v_current.state->'cropTracker' is distinct from p_state->'cropTracker' then
    v_changed_sections := array_append(v_changed_sections, 'crop tracker');
  end if;

  insert into public.farm_workspace_snapshot_history(
    farm_id, revision, state, updated_at, updated_by, change_kind, changed_sections
  ) values (
    v_current.farm_id, v_current.revision, v_current.state, v_current.updated_at,
    v_current.updated_by, v_current.change_kind, v_current.changed_sections
  )
  on conflict (farm_id, revision) do nothing;

  delete from public.farm_workspace_snapshot_history
   where farm_id = p_farm_id
     and revision not in (
       select revision
         from public.farm_workspace_snapshot_history
        where farm_id = p_farm_id
        order by revision desc
        limit 19
     );

  update public.farm_workspace_snapshots
     set revision = v_current.revision + 1,
         state = p_state,
         updated_at = now(),
         updated_by = v_user,
         change_kind = p_change_kind,
         changed_sections = v_changed_sections
   where farm_id = p_farm_id
   returning * into v_current;
  return jsonb_build_object(
    'status', 'saved',
    'revision', v_current.revision,
    'updated_at', v_current.updated_at
  );
end;
$$;

create or replace function public.create_farm_workspace_invite(
  p_farm_id uuid,
  p_token_hash text,
  p_invited_email text,
  p_role text
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_invite public.farm_workspace_invites%rowtype;
begin
  if v_user is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid invitation token' using errcode = '22023';
  end if;
  if p_invited_email is not null and length(btrim(p_invited_email)) > 254 then
    raise exception 'Email address is too long' using errcode = '22023';
  end if;
  if p_role is null or p_role not in ('editor', 'viewer') then
    raise exception 'Invitation role must be editor or viewer' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.farm_workspace_members
    where farm_id = p_farm_id and user_id = v_user and role = 'owner'
  ) then
    raise exception 'Only a farm owner can invite members' using errcode = '42501';
  end if;
  insert into public.farm_workspace_invites(
    farm_id, token_hash, invited_email, created_by, expires_at, role
  ) values (
    p_farm_id, lower(p_token_hash), nullif(lower(btrim(p_invited_email)), ''),
    v_user, now() + interval '7 days', p_role
  ) returning * into v_invite;
  insert into public.farm_workspace_activity(farm_id, actor_id, event_type, details)
    values(p_farm_id, v_user, 'invite_created', jsonb_build_object('role', p_role));
  return jsonb_build_object('invite_id', v_invite.id, 'expires_at', v_invite.expires_at, 'role', v_invite.role);
end;
$$;

create or replace function public.accept_farm_workspace_invite(p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_email text;
  v_invite public.farm_workspace_invites%rowtype;
begin
  if v_user is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  select lower(coalesce(u.email, '')) into v_email
    from auth.users u
   where u.id = v_user and u.email_confirmed_at is not null;
  if v_email is null then
    raise exception 'Confirm your account email before joining a farm' using errcode = '42501';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid invitation code' using errcode = '22023';
  end if;
  select * into v_invite
    from public.farm_workspace_invites
   where token_hash = lower(p_token_hash)
     and accepted_at is null and revoked_at is null and expires_at > now()
     and (invited_email is null or invited_email = v_email)
   for update;
  if not found then
    raise exception 'Invitation is invalid, expired, already used, or belongs to another email address' using errcode = '22023';
  end if;
  insert into public.farm_workspace_members(farm_id, user_id, role)
    values(v_invite.farm_id, v_user, v_invite.role)
    on conflict (farm_id, user_id) do nothing;
  update public.farm_workspace_invites
     set accepted_by = v_user, accepted_at = now()
   where id = v_invite.id;
  insert into public.farm_workspace_activity(farm_id, actor_id, event_type, target_user_id, details)
    values(v_invite.farm_id, v_user, 'member_joined', v_user, jsonb_build_object('role', v_invite.role));
  return jsonb_build_object('farm_id', v_invite.farm_id, 'role', v_invite.role);
end;
$$;

create or replace function public.list_farm_workspace_members(p_farm_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_members jsonb;
begin
  if v_user is null or not exists (
    select 1 from public.farm_workspace_members
    where farm_id = p_farm_id and user_id = v_user and role = 'owner'
  ) then
    raise exception 'Only a farm owner can manage members' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id', m.user_id,
    'email', coalesce(u.email, ''),
    'role', m.role,
    'joined_at', m.created_at
  ) order by case m.role when 'owner' then 0 when 'editor' then 1 else 2 end, m.created_at), '[]'::jsonb)
    into v_members
    from public.farm_workspace_members m
    left join auth.users u on u.id = m.user_id
   where m.farm_id = p_farm_id;
  return v_members;
end;
$$;

create or replace function public.set_farm_workspace_member_role(
  p_farm_id uuid, p_user_id uuid, p_role text
)
returns boolean
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null or not exists (
    select 1 from public.farm_workspace_members
    where farm_id = p_farm_id and user_id = v_user and role = 'owner'
  ) then
    raise exception 'Only a farm owner can manage member access' using errcode = '42501';
  end if;
  if p_role is null or p_role not in ('editor', 'viewer') then
    raise exception 'Member role must be editor or viewer' using errcode = '22023';
  end if;
  update public.farm_workspace_members
     set role = p_role
   where farm_id = p_farm_id and user_id = p_user_id and role <> 'owner';
  if not found then
    raise exception 'Member not found or owner access cannot be changed here' using errcode = 'P0002';
  end if;
  insert into public.farm_workspace_activity(farm_id, actor_id, event_type, target_user_id, details)
    values(p_farm_id, v_user, 'role_changed', p_user_id, jsonb_build_object('role', p_role));
  return true;
end;
$$;

create or replace function public.remove_farm_workspace_member(p_farm_id uuid, p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null or not exists (
    select 1 from public.farm_workspace_members
    where farm_id = p_farm_id and user_id = v_user and role = 'owner'
  ) then
    raise exception 'Only a farm owner can remove members' using errcode = '42501';
  end if;
  delete from public.farm_workspace_members
   where farm_id = p_farm_id and user_id = p_user_id and role <> 'owner';
  if not found then
    raise exception 'Member not found or the owner cannot be removed' using errcode = 'P0002';
  end if;
  insert into public.farm_workspace_activity(farm_id, actor_id, event_type, target_user_id)
    values(p_farm_id, v_user, 'member_removed', p_user_id);
  return true;
end;
$$;

create or replace function public.leave_farm_workspace(p_farm_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  delete from public.farm_workspace_members
   where farm_id = p_farm_id and user_id = v_user and role <> 'owner';
  if not found then
    raise exception 'Members may leave; an owner must transfer ownership first' using errcode = '42501';
  end if;
  insert into public.farm_workspace_activity(farm_id, actor_id, event_type, target_user_id)
    values(p_farm_id, v_user, 'member_left', v_user);
  return true;
end;
$$;

create or replace function public.transfer_farm_workspace_ownership(p_farm_id uuid, p_new_owner uuid)
returns boolean
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null or not exists (
    select 1 from public.farm_workspace_members
    where farm_id = p_farm_id and user_id = v_user and role = 'owner'
  ) then
    raise exception 'Only a farm owner can transfer ownership' using errcode = '42501';
  end if;
  if p_new_owner = v_user or not exists (
    select 1 from public.farm_workspace_members
    where farm_id = p_farm_id and user_id = p_new_owner and role in ('editor', 'viewer')
  ) then
    raise exception 'Choose another existing farm member as the new owner' using errcode = '22023';
  end if;
  update public.farm_workspace_members set role = 'editor'
   where farm_id = p_farm_id and user_id = v_user and role = 'owner';
  update public.farm_workspace_members set role = 'owner'
   where farm_id = p_farm_id and user_id = p_new_owner;
  update public.farm_workspaces set created_by = p_new_owner where id = p_farm_id;
  insert into public.farm_workspace_activity(farm_id, actor_id, event_type, target_user_id)
    values(p_farm_id, v_user, 'ownership_transferred', p_new_owner);
  return true;
end;
$$;

create or replace function public.delete_farm_workspace(p_farm_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null or not exists (
    select 1 from public.farm_workspace_members
    where farm_id = p_farm_id and user_id = v_user and role = 'owner'
  ) then
    raise exception 'Only a farm owner can delete a farm' using errcode = '42501';
  end if;
  delete from public.farm_workspaces where id = p_farm_id;
  return found;
end;
$$;

create or replace function public.list_farm_workspace_history(p_farm_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_history jsonb;
begin
  if v_user is null or not exists (
    select 1 from public.farm_workspace_members
    where farm_id = p_farm_id and user_id = v_user
  ) then
    raise exception 'Farm membership required' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(version order by (version->>'revision')::bigint desc), '[]'::jsonb)
    into v_history
    from (
      select jsonb_build_object(
        'revision', h.revision, 'updated_at', h.updated_at,
        'actor', coalesce(u.email, 'Former account'),
        'change_kind', h.change_kind, 'changed_sections', h.changed_sections,
        'recoverable', true
      ) as version
        from public.farm_workspace_snapshot_history h
        left join auth.users u on u.id = h.updated_by
       where h.farm_id = p_farm_id
      union all
      select jsonb_build_object(
        'revision', s.revision, 'updated_at', s.updated_at,
        'actor', coalesce(u.email, 'Former account'),
        'change_kind', s.change_kind, 'changed_sections', s.changed_sections,
        'recoverable', false
      ) as version
        from public.farm_workspace_snapshots s
        left join auth.users u on u.id = s.updated_by
       where s.farm_id = p_farm_id
    ) versions;
  return v_history;
end;
$$;

create or replace function public.list_farm_workspace_activity(p_farm_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_activity jsonb;
begin
  if v_user is null or not exists (
    select 1 from public.farm_workspace_members
    where farm_id = p_farm_id and user_id = v_user
  ) then
    raise exception 'Farm membership required' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'event_type', a.event_type,
    'actor', coalesce(actor.email, 'Former account'),
    'target', coalesce(target.email, ''),
    'details', a.details,
    'created_at', a.created_at
  ) order by a.id desc), '[]'::jsonb)
    into v_activity
    from (
      select *
        from public.farm_workspace_activity
       where farm_id = p_farm_id
       order by id desc
       limit 100
    ) a
    left join auth.users actor on actor.id = a.actor_id
    left join auth.users target on target.id = a.target_user_id
   where a.farm_id = p_farm_id;
  return v_activity;
end;
$$;

create or replace function public.restore_farm_workspace_snapshot(p_farm_id uuid, p_revision bigint)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_current public.farm_workspace_snapshots%rowtype;
  v_state jsonb;
begin
  if v_user is null or not exists (
    select 1 from public.farm_workspace_members
    where farm_id = p_farm_id and user_id = v_user and role in ('owner', 'editor')
  ) then
    raise exception 'Editor access is required to restore a farm version' using errcode = '42501';
  end if;
  select * into v_current
    from public.farm_workspace_snapshots
   where farm_id = p_farm_id;
  if not found then
    raise exception 'Farm snapshot not found' using errcode = 'P0002';
  end if;
  select state into v_state
    from public.farm_workspace_snapshot_history
   where farm_id = p_farm_id and revision = p_revision;
  if not found then
    raise exception 'That recovery version is no longer available' using errcode = 'P0002';
  end if;
  return public.save_farm_workspace_snapshot(p_farm_id, v_state, v_current.revision, 'restore');
end;
$$;

-- Keep the previous RPC signatures working for already-installed clients.
-- Old invitations are safely limited to read-only viewer access.
create or replace function public.save_farm_workspace_snapshot(
  p_farm_id uuid, p_state jsonb, p_expected_revision bigint
)
returns jsonb
language sql
security definer
set search_path = public, auth, pg_temp
as $$
  select public.save_farm_workspace_snapshot(p_farm_id, p_state, p_expected_revision, 'edit');
$$;

create or replace function public.create_farm_workspace_invite(
  p_farm_id uuid, p_token_hash text, p_invited_email text default null
)
returns jsonb
language sql
security definer
set search_path = public, auth, pg_temp
as $$
  select public.create_farm_workspace_invite(p_farm_id, p_token_hash, p_invited_email, 'viewer');
$$;

revoke all on function public.create_farm_workspace(text, jsonb) from public, anon;
revoke all on function public.save_farm_workspace_snapshot(uuid, jsonb, bigint, text) from public, anon;
revoke all on function public.save_farm_workspace_snapshot(uuid, jsonb, bigint) from public, anon;
revoke all on function public.create_farm_workspace_invite(uuid, text, text, text) from public, anon;
revoke all on function public.create_farm_workspace_invite(uuid, text, text) from public, anon;
revoke all on function public.accept_farm_workspace_invite(text) from public, anon;
revoke all on function public.list_farm_workspace_members(uuid) from public, anon;
revoke all on function public.set_farm_workspace_member_role(uuid, uuid, text) from public, anon;
revoke all on function public.remove_farm_workspace_member(uuid, uuid) from public, anon;
revoke all on function public.leave_farm_workspace(uuid) from public, anon;
revoke all on function public.transfer_farm_workspace_ownership(uuid, uuid) from public, anon;
revoke all on function public.delete_farm_workspace(uuid) from public, anon;
revoke all on function public.list_farm_workspace_history(uuid) from public, anon;
revoke all on function public.list_farm_workspace_activity(uuid) from public, anon;
revoke all on function public.restore_farm_workspace_snapshot(uuid, bigint) from public, anon;
grant execute on function public.create_farm_workspace(text, jsonb) to authenticated;
grant execute on function public.save_farm_workspace_snapshot(uuid, jsonb, bigint, text) to authenticated;
grant execute on function public.save_farm_workspace_snapshot(uuid, jsonb, bigint) to authenticated;
grant execute on function public.create_farm_workspace_invite(uuid, text, text, text) to authenticated;
grant execute on function public.create_farm_workspace_invite(uuid, text, text) to authenticated;
grant execute on function public.accept_farm_workspace_invite(text) to authenticated;
grant execute on function public.list_farm_workspace_members(uuid) to authenticated;
grant execute on function public.set_farm_workspace_member_role(uuid, uuid, text) to authenticated;
grant execute on function public.remove_farm_workspace_member(uuid, uuid) to authenticated;
grant execute on function public.leave_farm_workspace(uuid) to authenticated;
grant execute on function public.transfer_farm_workspace_ownership(uuid, uuid) to authenticated;
grant execute on function public.delete_farm_workspace(uuid) to authenticated;
grant execute on function public.list_farm_workspace_history(uuid) to authenticated;
grant execute on function public.list_farm_workspace_activity(uuid) to authenticated;
grant execute on function public.restore_farm_workspace_snapshot(uuid, bigint) to authenticated;

commit;
