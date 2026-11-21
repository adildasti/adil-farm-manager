-- Villicus private per-user farm snapshot store.
-- Run once in the Supabase SQL editor before enabling account sync in the app.
begin;

create table if not exists public.farm_snapshots (
  user_id uuid primary key references auth.users(id) on delete cascade,
  revision bigint not null default 1 check (revision > 0),
  state jsonb not null check (jsonb_typeof(state) = 'object'),
  updated_at timestamptz not null default now()
);

alter table public.farm_snapshots enable row level security;
revoke all on public.farm_snapshots from anon, authenticated;
grant select on public.farm_snapshots to authenticated;

drop policy if exists "Users can read their own farm" on public.farm_snapshots;
create policy "Users can read their own farm"
  on public.farm_snapshots for select to authenticated
  using (auth.uid() = user_id);

create or replace function public.save_farm_snapshot(p_state jsonb, p_expected_revision bigint)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_current public.farm_snapshots%rowtype;
begin
  if v_user is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if p_state is null or jsonb_typeof(p_state) <> 'object' then
    raise exception 'Farm snapshot must be a JSON object' using errcode = '22023';
  end if;
  if pg_column_size(p_state) > 25000000 then
    raise exception 'Farm snapshot exceeds 25 MB' using errcode = '22023';
  end if;

  -- Serialize first-time inserts and updates for the same user, then compare revisions.
  perform pg_advisory_xact_lock(hashtextextended(v_user::text, 0));
  select * into v_current from public.farm_snapshots where user_id = v_user for update;

  if not found then
    if coalesce(p_expected_revision, 0) <> 0 then
      return jsonb_build_object('status','conflict','revision',0,'state',null);
    end if;
    insert into public.farm_snapshots(user_id, revision, state, updated_at)
      values(v_user, 1, p_state, now()) returning * into v_current;
  else
    if p_expected_revision is null or p_expected_revision <> v_current.revision then
      return jsonb_build_object('status','conflict','revision',v_current.revision,'state',v_current.state,'updated_at',v_current.updated_at);
    end if;
    update public.farm_snapshots
       set revision = v_current.revision + 1, state = p_state, updated_at = now()
     where user_id = v_user returning * into v_current;
  end if;

  return jsonb_build_object('status','saved','revision',v_current.revision,'updated_at',v_current.updated_at);
end;
$$;

revoke all on function public.save_farm_snapshot(jsonb, bigint) from public, anon;
grant execute on function public.save_farm_snapshot(jsonb, bigint) to authenticated;

commit;
