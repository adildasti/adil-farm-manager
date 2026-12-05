-- Keep each member's personal-expense category list in their private finance state.
begin;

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
    'personalExpenseCategories', (
      select coalesce(jsonb_agg(value), '[]'::jsonb)
        from jsonb_array_elements(case
          when jsonb_typeof(farm_state->'personalExpenseCategories') = 'array'
            then farm_state->'personalExpenseCategories'
          else '[]'::jsonb
        end) as categories(value)
       where jsonb_typeof(value) = 'string'
    ),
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
    'khataParties', 'khataEntries', 'personalExpenses', 'personalExpenseCategories'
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

update public.farm_workspace_snapshots
   set state = public.farm_workspace_public_state(state),
       changed_sections = array(
         select item.section from unnest(changed_sections) as item(section)
          where item.section <> 'personalExpenseCategories'
       );

update public.farm_workspace_snapshot_history
   set state = public.farm_workspace_public_state(state),
       changed_sections = array(
         select item.section from unnest(changed_sections) as item(section)
          where item.section <> 'personalExpenseCategories'
       );

commit;
