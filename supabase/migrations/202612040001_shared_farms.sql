-- Farm workspaces replace the previous one-private-snapshot-per-user model.
-- Existing snapshots are copied into a workspace owned by their current user.
begin;

create table if not exists public.farm_workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 120),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

create table if not exists public.farm_workspace_members (
  farm_id uuid not null references public.farm_workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'member')),
  created_at timestamptz not null default now(),
  primary key (farm_id, user_id)
);

create table if not exists public.farm_workspace_snapshots (
  farm_id uuid primary key references public.farm_workspaces(id) on delete cascade,
  revision bigint not null default 1 check (revision > 0),
  state jsonb not null check (jsonb_typeof(state) = 'object'),
  updated_at timestamptz not null default now()
);

create table if not exists public.farm_workspace_invites (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farm_workspaces(id) on delete cascade,
  token_hash text not null check (length(token_hash) = 64),
  invited_email text,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  accepted_by uuid references auth.users(id) on delete set null,
  accepted_at timestamptz,
  revoked_at timestamptz,
  unique (token_hash)
);

create index if not exists farm_workspace_members_user_idx
  on public.farm_workspace_members(user_id, farm_id);
create index if not exists farm_workspace_invites_farm_idx
  on public.farm_workspace_invites(farm_id, created_at desc);

alter table public.farm_workspaces enable row level security;
alter table public.farm_workspace_members enable row level security;
alter table public.farm_workspace_snapshots enable row level security;
alter table public.farm_workspace_invites enable row level security;

revoke all on public.farm_workspaces, public.farm_workspace_members,
  public.farm_workspace_snapshots, public.farm_workspace_invites from anon, authenticated;
grant select on public.farm_workspaces, public.farm_workspace_members,
  public.farm_workspace_snapshots to authenticated;

drop policy if exists "Members can read their farm workspaces" on public.farm_workspaces;
create policy "Members can read their farm workspaces"
  on public.farm_workspaces for select to authenticated
  using (exists (
    select 1 from public.farm_workspace_members m
    where m.farm_id = id and m.user_id = auth.uid()
  ));

drop policy if exists "Members can read workspace membership" on public.farm_workspace_members;
create policy "Members can read workspace membership"
  on public.farm_workspace_members for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "Members can read their farm snapshot" on public.farm_workspace_snapshots;
create policy "Members can read their farm snapshot"
  on public.farm_workspace_snapshots for select to authenticated
  using (exists (
    select 1 from public.farm_workspace_members m
    where m.farm_id = farm_workspace_snapshots.farm_id and m.user_id = auth.uid()
  ));

-- Preserve every existing per-user snapshot as that user's first farm.
insert into public.farm_workspaces(id, name, created_by)
select
  (substr(md5(s.user_id::text), 1, 8) || '-' ||
   substr(md5(s.user_id::text), 9, 4) || '-' ||
   substr(md5(s.user_id::text), 13, 4) || '-' ||
   substr(md5(s.user_id::text), 17, 4) || '-' ||
   substr(md5(s.user_id::text), 21, 12))::uuid,
  left(coalesce(nullif(btrim(s.state #>> '{settings,farmName}'), ''), 'My Farm'), 120),
  s.user_id
from public.farm_snapshots s
where not exists (
  select 1 from public.farm_workspace_members m
  where m.user_id = s.user_id and m.role = 'owner'
)
on conflict (id) do nothing;

insert into public.farm_workspace_members(farm_id, user_id, role)
select w.id, w.created_by, 'owner'
from public.farm_workspaces w
where not exists (
  select 1 from public.farm_workspace_members m
  where m.farm_id = w.id and m.user_id = w.created_by
)
on conflict (farm_id, user_id) do nothing;

insert into public.farm_workspace_snapshots(farm_id, revision, state, updated_at)
select
  w.id,
  s.revision,
  s.state,
  s.updated_at
from public.farm_snapshots s
join public.farm_workspaces w
  on w.id = (substr(md5(s.user_id::text), 1, 8) || '-' ||
             substr(md5(s.user_id::text), 9, 4) || '-' ||
             substr(md5(s.user_id::text), 13, 4) || '-' ||
             substr(md5(s.user_id::text), 17, 4) || '-' ||
             substr(md5(s.user_id::text), 21, 12))::uuid
where not exists (
  select 1 from public.farm_workspace_snapshots fs where fs.farm_id = w.id
)
on conflict (farm_id) do nothing;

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

  insert into public.farm_workspaces(name, created_by)
    values(btrim(p_name), v_user) returning id into v_farm;
  insert into public.farm_workspace_members(farm_id, user_id, role)
    values(v_farm, v_user, 'owner');
  insert into public.farm_workspace_snapshots(farm_id, revision, state)
    values(v_farm, 1, p_state);
  return jsonb_build_object('farm_id', v_farm, 'revision', 1);
end;
$$;

create or replace function public.save_farm_workspace_snapshot(p_farm_id uuid, p_state jsonb, p_expected_revision bigint)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_current public.farm_workspace_snapshots%rowtype;
begin
  if v_user is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if p_state is null or jsonb_typeof(p_state) <> 'object' or pg_column_size(p_state) > 25000000 then
    raise exception 'Farm snapshot must be an object no larger than 25 MB' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.farm_workspace_members
    where farm_id = p_farm_id and user_id = v_user
  ) then
    raise exception 'Farm membership required' using errcode = '42501';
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

  update public.farm_workspace_snapshots
     set revision = v_current.revision + 1, state = p_state, updated_at = now()
   where farm_id = p_farm_id
   returning * into v_current;
  return jsonb_build_object('status', 'saved', 'revision', v_current.revision, 'updated_at', v_current.updated_at);
end;
$$;

create or replace function public.create_farm_workspace_invite(
  p_farm_id uuid, p_token_hash text, p_invited_email text default null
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
  if not exists (
    select 1 from public.farm_workspace_members
    where farm_id = p_farm_id and user_id = v_user and role = 'owner'
  ) then
    raise exception 'Only a farm owner can invite members' using errcode = '42501';
  end if;
  insert into public.farm_workspace_invites(farm_id, token_hash, invited_email, created_by, expires_at)
    values(p_farm_id, lower(p_token_hash), nullif(lower(btrim(p_invited_email)), ''), v_user, now() + interval '7 days')
    returning * into v_invite;
  return jsonb_build_object('invite_id', v_invite.id, 'expires_at', v_invite.expires_at);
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
    values(v_invite.farm_id, v_user, 'member')
    on conflict (farm_id, user_id) do nothing;
  update public.farm_workspace_invites
     set accepted_by = v_user, accepted_at = now()
   where id = v_invite.id;
  return jsonb_build_object('farm_id', v_invite.farm_id);
end;
$$;

create or replace function public.revoke_farm_workspace_invite(p_invite_id uuid)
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
  update public.farm_workspace_invites i
     set revoked_at = now()
   where i.id = p_invite_id and i.accepted_at is null and i.revoked_at is null
     and exists (
       select 1 from public.farm_workspace_members m
       where m.farm_id = i.farm_id and m.user_id = v_user and m.role = 'owner'
     );
  return found;
end;
$$;

revoke all on function public.create_farm_workspace(text, jsonb) from public, anon;
revoke all on function public.save_farm_workspace_snapshot(uuid, jsonb, bigint) from public, anon;
revoke all on function public.create_farm_workspace_invite(uuid, text, text) from public, anon;
revoke all on function public.accept_farm_workspace_invite(text) from public, anon;
revoke all on function public.revoke_farm_workspace_invite(uuid) from public, anon;
grant execute on function public.create_farm_workspace(text, jsonb) to authenticated;
grant execute on function public.save_farm_workspace_snapshot(uuid, jsonb, bigint) to authenticated;
grant execute on function public.create_farm_workspace_invite(uuid, text, text) to authenticated;
grant execute on function public.accept_farm_workspace_invite(text) to authenticated;
grant execute on function public.revoke_farm_workspace_invite(uuid) to authenticated;

commit;
