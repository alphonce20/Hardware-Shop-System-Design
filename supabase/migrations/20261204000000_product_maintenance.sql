-- Product maintenance: price changes with history, stock adjustments, archive/delete/restore.

create function public.get_product_catalog(p_branch_id uuid default null)
returns table (
  product_id uuid,
  name text,
  sku text,
  unit_abbreviation text,
  is_active boolean,
  retail_price numeric,
  wholesale_price numeric,
  previous_retail_price numeric,
  price_changed_at timestamptz,
  quantity numeric,
  unit_cost numeric,
  has_history boolean
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_branch_id uuid;
begin
  v_profile := public.current_profile();
  if v_profile.id is null then raise exception 'active_profile_required'; end if;
  v_branch_id := case when v_profile.role = 'owner' then p_branch_id else v_profile.branch_id end;

  return query
  select
    p.id,
    p.name,
    p.sku,
    u.abbreviation,
    p.is_active,
    cur.retail,
    cur.wholesale,
    prev.amount,
    cur.changed_at,
    coalesce((
      select sum(sb.quantity) from public.stock_balances sb
      join public.inventory_locations il on il.id = sb.location_id
      where sb.product_id = p.id and il.is_active
        and (v_branch_id is null or il.branch_id = v_branch_id)
    ), 0),
    case when v_profile.role = 'owner' then pc.unit_cost else null end,
    (
      exists (select 1 from public.sale_items si where si.product_id = p.id)
      or exists (select 1 from public.supplier_purchases sp where sp.product_id = p.id)
    )
  from public.products p
  join public.product_units pu on pu.product_id = p.id and pu.is_base_unit
  join public.units_of_measure u on u.id = pu.unit_id
  left join public.product_costs pc on pc.product_id = p.id and pc.unit_id = pu.id
  left join lateral (
    select
      max(bp.amount) filter (where bp.price_type = 'retail') as retail,
      max(bp.amount) filter (where bp.price_type = 'wholesale') as wholesale,
      max(bp.effective_from) as changed_at
    from public.branch_prices bp
    where bp.product_id = p.id and bp.unit_id = pu.id and bp.effective_to is null
      and (v_branch_id is null or bp.branch_id = v_branch_id)
  ) cur on true
  left join lateral (
    select bp.amount from public.branch_prices bp
    where bp.product_id = p.id and bp.unit_id = pu.id and bp.price_type = 'retail'
      and bp.effective_to is not null
      and (v_branch_id is null or bp.branch_id = v_branch_id)
    order by bp.effective_to desc limit 1
  ) prev on true
  where p.organization_id = v_profile.organization_id
  order by p.is_active desc, p.name;
end;
$$;

create function public.update_product_price(
  p_product_id uuid,
  p_retail_price numeric,
  p_wholesale_price numeric
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_unit_id uuid;
  v_old jsonb;
begin
  v_profile := public.current_profile();
  if v_profile.id is null or v_profile.role <> 'owner' then raise exception 'owner_required'; end if;
  if p_retail_price <= 0 or p_wholesale_price <= 0 then raise exception 'invalid_product_amount_or_quantity'; end if;

  select pu.id into v_unit_id from public.product_units pu
  join public.products p on p.id = pu.product_id
  where pu.product_id = p_product_id and pu.is_base_unit and p.organization_id = v_profile.organization_id;
  if v_unit_id is null then raise exception 'product_not_found'; end if;

  select jsonb_build_object(
    'retail', max(amount) filter (where price_type = 'retail'),
    'wholesale', max(amount) filter (where price_type = 'wholesale')
  ) into v_old
  from public.branch_prices where product_id = p_product_id and unit_id = v_unit_id and effective_to is null;

  -- Close current prices, then open new ones so history is preserved.
  update public.branch_prices set effective_to = now()
  where product_id = p_product_id and unit_id = v_unit_id and effective_to is null;

  insert into public.branch_prices (organization_id, branch_id, product_id, unit_id, price_type, amount, created_by)
  select v_profile.organization_id, b.id, p_product_id, v_unit_id, prices.price_type, prices.amount, v_profile.id
  from public.branches b
  cross join (values ('retail'::text, p_retail_price), ('wholesale'::text, p_wholesale_price)) prices(price_type, amount)
  where b.organization_id = v_profile.organization_id and b.is_active;

  insert into public.audit_logs (organization_id, actor_id, actor_role, action, entity_type, entity_id, details)
  values (
    v_profile.organization_id, v_profile.id, v_profile.role, 'product_price_changed', 'product', p_product_id,
    jsonb_build_object('old', v_old, 'new', jsonb_build_object('retail', p_retail_price, 'wholesale', p_wholesale_price))
  );
end;
$$;

create function public.adjust_stock(
  p_branch_id uuid,
  p_product_id uuid,
  p_new_quantity numeric,
  p_reason text,
  p_client_transaction_id uuid
)
returns numeric
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_branch_id uuid;
  v_location_id uuid;
  v_current numeric(14, 3);
  v_change numeric(14, 3);
begin
  v_profile := public.current_profile();
  if v_profile.id is null then raise exception 'active_profile_required'; end if;
  v_branch_id := case when v_profile.role = 'owner' then p_branch_id else v_profile.branch_id end;
  if v_branch_id is null then raise exception 'authorized_branch_required'; end if;
  if p_new_quantity is null or p_new_quantity < 0 then raise exception 'invalid_product_amount_or_quantity'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'reason_required'; end if;

  -- A retried request returns the already recorded result.
  if exists (select 1 from public.stock_movements where reference_id = p_client_transaction_id and movement_type = 'adjustment') then
    select sb.quantity into v_current from public.stock_balances sb
    join public.inventory_locations il on il.id = sb.location_id
    where il.branch_id = v_branch_id and il.location_type = 'branch' and sb.product_id = p_product_id;
    return coalesce(v_current, 0);
  end if;

  select il.id into v_location_id from public.inventory_locations il
  join public.branches b on b.id = il.branch_id
  where il.branch_id = v_branch_id and il.location_type = 'branch' and b.organization_id = v_profile.organization_id;
  if v_location_id is null then raise exception 'authorized_branch_required'; end if;
  if not exists (select 1 from public.products where id = p_product_id and organization_id = v_profile.organization_id and is_active) then
    raise exception 'product_not_found';
  end if;

  select quantity into v_current from public.stock_balances
  where location_id = v_location_id and product_id = p_product_id for update;
  v_current := coalesce(v_current, 0);
  v_change := p_new_quantity - v_current;
  if v_change = 0 then return v_current; end if;

  insert into public.stock_balances (organization_id, location_id, product_id, quantity)
  values (v_profile.organization_id, v_location_id, p_product_id, p_new_quantity)
  on conflict (location_id, product_id) do update set quantity = excluded.quantity, updated_at = now();

  insert into public.stock_movements (
    organization_id, location_id, product_id, quantity_change, movement_type, reference_id, created_by
  ) values (
    v_profile.organization_id, v_location_id, p_product_id, v_change, 'adjustment', p_client_transaction_id, v_profile.id
  );

  insert into public.audit_logs (organization_id, actor_id, actor_role, branch_id, action, entity_type, entity_id, reason, details)
  values (
    v_profile.organization_id, v_profile.id, v_profile.role, v_branch_id, 'stock_adjusted', 'product', p_product_id,
    trim(p_reason), jsonb_build_object('before', v_current, 'after', p_new_quantity)
  );
  return p_new_quantity;
end;
$$;

-- Returns 'deleted' when the product has no history, otherwise 'archived'.
create function public.delete_product(p_product_id uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_result text;
begin
  v_profile := public.current_profile();
  if v_profile.id is null or v_profile.role <> 'owner' then raise exception 'owner_required'; end if;
  if not exists (select 1 from public.products where id = p_product_id and organization_id = v_profile.organization_id) then
    raise exception 'product_not_found';
  end if;

  if exists (select 1 from public.sale_items where product_id = p_product_id)
     or exists (select 1 from public.supplier_purchases where product_id = p_product_id) then
    update public.products set is_active = false, updated_at = now() where id = p_product_id;
    v_result := 'archived';
  else
    delete from public.stock_thresholds where product_id = p_product_id;
    delete from public.stock_movements where product_id = p_product_id;
    delete from public.stock_balances where product_id = p_product_id;
    delete from public.branch_prices where product_id = p_product_id;
    delete from public.product_costs where product_id = p_product_id;
    delete from public.product_units where product_id = p_product_id;
    delete from public.products where id = p_product_id;
    v_result := 'deleted';
  end if;

  insert into public.audit_logs (organization_id, actor_id, actor_role, action, entity_type, entity_id, details)
  values (v_profile.organization_id, v_profile.id, v_profile.role, 'product_' || v_result, 'product', p_product_id, '{}'::jsonb);
  return v_result;
end;
$$;

create function public.restore_product(p_product_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
begin
  v_profile := public.current_profile();
  if v_profile.id is null or v_profile.role <> 'owner' then raise exception 'owner_required'; end if;
  update public.products set is_active = true, updated_at = now()
  where id = p_product_id and organization_id = v_profile.organization_id;
  if not found then raise exception 'product_not_found'; end if;
  insert into public.audit_logs (organization_id, actor_id, actor_role, action, entity_type, entity_id, details)
  values (v_profile.organization_id, v_profile.id, v_profile.role, 'product_restored', 'product', p_product_id, '{}'::jsonb);
end;
$$;

grant execute on function public.get_product_catalog(uuid) to authenticated;
grant execute on function public.update_product_price(uuid, numeric, numeric) to authenticated;
grant execute on function public.adjust_stock(uuid, uuid, numeric, text, uuid) to authenticated;
grant execute on function public.delete_product(uuid) to authenticated;
grant execute on function public.restore_product(uuid) to authenticated;
