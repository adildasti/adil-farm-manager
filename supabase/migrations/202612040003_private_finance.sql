-- Keep bank, Khata, and personal-expense records in per-member stores, separate from shared
-- farm snapshots, recovery history, and other members' financial data.
begin;

create table if not exists public.farm_workspace_private_finance (
  farm_id uuid not null references public.farm_workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  revision bigint not null default 1 check (revision > 0),
  state jsonb not null default '{}'::jsonb check (jsonb_typeof(state) = 'object'),
  updated_at timestamptz not null default now(),
  primary key (farm_id, user_id)
);

alter table public.farm_workspace_private_finance enable row level security;
revoke all on public.farm_workspace_private_finance from anon, authenticated;

create or replace function public.farm_workspace_private_finance_state(p_state jsonb)
returns jsonb
language sql
immutable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'bankAccounts', coalesce(farm_state->'bankAccounts', '[]'::jsonb),
    'bankTransactions', coalesce(farm_state->'bankTransactions', '[]'::jsonb),
    'bankReconciliations', coalesce(farm_state->'bankReconciliations', '[]'::jsonb),
    'khataParties', coalesce(farm_state->'khataParties', '[]'::jsonb),
    'khataEntries', coalesce(farm_state->'khataEntries', '[]'::jsonb),
    'personalExpenses', coalesce(farm_state->'personalExpenses', '[]'::jsonb),
    'auditTrail', (
      select coalesce(jsonb_agg(item), '[]'::jsonb)
        from jsonb_array_elements(case
          when jsonb_typeof(farm_state->'auditTrail') = 'array' then farm_state->'auditTrail'
          else '[]'::jsonb
        end) as records(item)
       where item->>'entity' in (
         'bankAccount', 'bankTransaction', 'bankTransfer', 'bankReconciliation',
         'khataParty', 'khataEntry', 'personalExpense'
       )
    )
  )
    from (select case
      when jsonb_typeof(p_state->'farm') = 'object' then p_state->'farm'
      else coalesce(p_state, '{}'::jsonb)
    end as farm_state) source;
$$;

create or replace function public.farm_workspace_public_state(p_state jsonb)
returns jsonb
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  v_state jsonb := coalesce(p_state, '{}'::jsonb);
  v_farm jsonb;
  v_rows jsonb;
  v_wrapped boolean := jsonb_typeof(p_state->'farm') = 'object';
begin
  v_farm := case when v_wrapped then p_state->'farm' else v_state end;
  v_farm := v_farm - array[
    'bankAccounts', 'bankTransactions', 'bankReconciliations',
    'khataParties', 'khataEntries', 'personalExpenses'
  ];
  if jsonb_typeof(v_farm->'auditTrail') = 'array' then
    select coalesce(jsonb_agg(item), '[]'::jsonb)
      into v_rows
      from jsonb_array_elements(v_farm->'auditTrail') as records(item)
     where coalesce(item->>'entity','') not in (
       'bankAccount', 'bankTransaction', 'bankTransfer', 'bankReconciliation',
       'khataParty', 'khataEntry', 'personalExpense'
     );
    v_farm := jsonb_set(v_farm, '{auditTrail}', v_rows, true);
  end if;
  if v_wrapped then return jsonb_set(v_state, '{farm}', v_farm, true); end if;
  return v_farm;
end;
$$;

-- Preserve the latest financial data for the current farm owner before
-- removing it from shared snapshots and all member-visible recovery versions.
insert into public.farm_workspace_private_finance(farm_id, user_id, state)
select fs.farm_id, owner_member.user_id, public.farm_workspace_private_finance_state(fs.state)
  from public.farm_workspace_snapshots fs
  join public.farm_workspace_members owner_member
    on owner_member.farm_id = fs.farm_id and owner_member.role = 'owner'
on conflict (farm_id, user_id) do nothing;

update public.farm_workspace_snapshots
   set state = public.farm_workspace_public_state(state),
       changed_sections = array(
         select item.section from unnest(changed_sections) as item(section)
          where item.section not in (
            'bankAccounts', 'bankTransactions', 'bankReconciliations',
            'khataParties', 'khataEntries', 'personalExpenses'
          )
       );

update public.farm_workspace_snapshot_history
   set state = public.farm_workspace_public_state(state),
       changed_sections = array(
         select item.section from unnest(changed_sections) as item(section)
          where item.section not in (
            'bankAccounts', 'bankTransactions', 'bankReconciliations',
            'khataParties', 'khataEntries', 'personalExpenses'
          )
       );

create or replace function public.farm_workspace_strip_private_finance()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.state := public.farm_workspace_public_state(new.state);
  return new;
end;
$$;

drop trigger if exists farm_workspace_snapshots_strip_private_finance
  on public.farm_workspace_snapshots;
create trigger farm_workspace_snapshots_strip_private_finance
  before insert or update of state on public.farm_workspace_snapshots
  for each row execute function public.farm_workspace_strip_private_finance();

drop trigger if exists farm_workspace_history_strip_private_finance
  on public.farm_workspace_snapshot_history;
create trigger farm_workspace_history_strip_private_finance
  before insert or update of state on public.farm_workspace_snapshot_history
  for each row execute function public.farm_workspace_strip_private_finance();

create or replace function public.get_farm_workspace_private_finance(p_farm_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_state jsonb;
  v_revision bigint;
begin
  if v_user is null or not exists (
    select 1 from public.farm_workspace_members
     where farm_id = p_farm_id and user_id = v_user
  ) then
    raise exception 'Farm membership is required to access personal financial records' using errcode = '42501';
  end if;
  select state, revision into v_state, v_revision
    from public.farm_workspace_private_finance
   where farm_id = p_farm_id and user_id = v_user;
  return jsonb_build_object(
    'revision', coalesce(v_revision, 0),
    'state', coalesce(v_state, public.farm_workspace_private_finance_state('{}'::jsonb))
  );
end;
$$;

create or replace function public.create_farm_workspace_with_private_finance(
  p_name text, p_state jsonb, p_private_finance jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_result jsonb;
  v_farm_id uuid;
  v_user uuid := auth.uid();
begin
  if p_private_finance is null or jsonb_typeof(p_private_finance) <> 'object'
     or pg_column_size(p_private_finance) > 25000000 then
    raise exception 'Private financial records must be an object no larger than 25 MB' using errcode = '22023';
  end if;
  v_result := public.create_farm_workspace(p_name, p_state);
  v_farm_id := (v_result->>'farm_id')::uuid;
  insert into public.farm_workspace_private_finance(farm_id, user_id, revision, state)
    values(v_farm_id, v_user, 1, public.farm_workspace_private_finance_state(p_private_finance));
  return v_result;
end;
$$;

create or replace function public.save_farm_workspace_member_private_finance(
  p_farm_id uuid, p_private_finance jsonb, p_expected_revision bigint
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_current_revision bigint;
begin
  if v_user is null or not exists (
    select 1 from public.farm_workspace_members
     where farm_id = p_farm_id and user_id = v_user
  ) then
    raise exception 'Farm membership is required to save personal financial records' using errcode = '42501';
  end if;
  if p_private_finance is null or jsonb_typeof(p_private_finance) <> 'object'
     or pg_column_size(p_private_finance) > 25000000 then
    raise exception 'Private financial records must be an object no larger than 25 MB' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_farm_id::text || ':' || v_user::text, 0));
  select revision into v_current_revision
    from public.farm_workspace_private_finance
   where farm_id = p_farm_id and user_id = v_user
   for update;
  if not found then
    if coalesce(p_expected_revision, 0) <> 0 then
      return jsonb_build_object('status', 'conflict', 'revision', 0);
    end if;
    insert into public.farm_workspace_private_finance(farm_id, user_id, revision, state)
      values(p_farm_id, v_user, 1, public.farm_workspace_private_finance_state(p_private_finance));
    return jsonb_build_object('status', 'saved', 'revision', 1);
  end if;
  if p_expected_revision is null or p_expected_revision <> v_current_revision then
    return jsonb_build_object('status', 'conflict', 'revision', v_current_revision);
  end if;
  update public.farm_workspace_private_finance
     set revision = v_current_revision + 1,
         state = public.farm_workspace_private_finance_state(p_private_finance),
         updated_at = now()
   where farm_id = p_farm_id and user_id = v_user;
  return jsonb_build_object('status', 'saved', 'revision', v_current_revision + 1);
end;
$$;

create or replace function public.save_farm_workspace_with_private_finance(
  p_farm_id uuid,
  p_state jsonb,
  p_private_finance jsonb,
  p_expected_revision bigint,
  p_expected_private_revision bigint,
  p_change_kind text default 'edit'
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_result jsonb;
  v_private_result jsonb;
  v_current_private_revision bigint;
begin
  if v_user is null or not exists (
    select 1 from public.farm_workspace_members
     where farm_id = p_farm_id and user_id = v_user
  ) then
    raise exception 'Farm membership is required to save personal financial records' using errcode = '42501';
  end if;
  if p_private_finance is null or jsonb_typeof(p_private_finance) <> 'object'
     or pg_column_size(p_private_finance) > 25000000 then
    raise exception 'Private financial records must be an object no larger than 25 MB' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_farm_id::text || ':' || v_user::text, 0));
  select revision into v_current_private_revision
    from public.farm_workspace_private_finance
   where farm_id = p_farm_id and user_id = v_user
   for update;
  if coalesce(p_expected_private_revision, 0) <> coalesce(v_current_private_revision, 0) then
    return jsonb_build_object(
      'status', 'private_conflict',
      'private_revision', coalesce(v_current_private_revision, 0)
    );
  end if;
  v_result := public.save_farm_workspace_snapshot(
    p_farm_id, p_state, p_expected_revision, p_change_kind
  );
  if v_result->>'status' = 'saved' then
    v_private_result := public.save_farm_workspace_member_private_finance(
      p_farm_id, p_private_finance, p_expected_private_revision
    );
    if v_private_result->>'status' <> 'saved' then
      return jsonb_build_object(
        'status', 'private_conflict',
        'revision', (v_result->>'revision')::bigint,
        'private_revision', (v_private_result->>'revision')::bigint
      );
    end if;
    v_result := v_result || jsonb_build_object('private_revision', (v_private_result->>'revision')::bigint);
  end if;
  return v_result;
end;
$$;

revoke all on function public.farm_workspace_private_finance_state(jsonb) from public, anon, authenticated;
revoke all on function public.farm_workspace_public_state(jsonb) from public, anon, authenticated;
revoke all on function public.farm_workspace_strip_private_finance() from public, anon, authenticated;
revoke all on function public.get_farm_workspace_private_finance(uuid) from public, anon;
revoke all on function public.create_farm_workspace_with_private_finance(text, jsonb, jsonb) from public, anon;
revoke all on function public.save_farm_workspace_member_private_finance(uuid, jsonb, bigint) from public, anon;
revoke all on function public.save_farm_workspace_with_private_finance(uuid, jsonb, jsonb, bigint, bigint, text) from public, anon;
grant execute on function public.get_farm_workspace_private_finance(uuid) to authenticated;
grant execute on function public.create_farm_workspace_with_private_finance(text, jsonb, jsonb) to authenticated;
grant execute on function public.save_farm_workspace_member_private_finance(uuid, jsonb, bigint) to authenticated;
grant execute on function public.save_farm_workspace_with_private_finance(uuid, jsonb, jsonb, bigint, bigint, text) to authenticated;

commit;
