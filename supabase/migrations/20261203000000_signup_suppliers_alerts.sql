-- Operator sign-up with Owner approval, stock-out alerts, suppliers/purchases,
-- operator product creation, and credit sales without a credit limit.

-- ---------------------------------------------------------------------------
-- Operator self-registration (Owner must approve before the account is usable)
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column approval_status text not null default 'approved'
  check (approval_status in ('pending', 'approved', 'rejected'));

create policy "users always read their own profile"
  on public.profiles for select to authenticated
  using (id = auth.uid());

create function public.list_signup_branches()
returns table (id uuid, name text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select b.id, b.name from public.branches b where b.is_active order by b.name;
$$;

create function public.handle_operator_signup()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_branch_id uuid;
  v_org_id uuid;
  v_name text;
begin
  if coalesce(new.raw_user_meta_data->>'signup_role', '') <> 'branch_operator' then
    return new;
  end if;
  begin
    v_branch_id := (new.raw_user_meta_data->>'requested_branch_id')::uuid;
  exception when others then
    return new;
  end;
  select b.organization_id into v_org_id from public.branches b where b.id = v_branch_id and b.is_active;
  if v_org_id is null then return new; end if;
  v_name := trim(coalesce(new.raw_user_meta_data->>'full_name', ''));
  if length(v_name) < 2 then return new; end if;
  insert into public.profiles (id, organization_id, full_name, phone, role, branch_id, is_active, approval_status)
  values (new.id, v_org_id, v_name, nullif(trim(new.raw_user_meta_data->>'phone'), ''),
    'branch_operator', v_branch_id, false, 'pending');
  return new;
end;
$$;

create trigger on_auth_user_created_operator
  after insert on auth.users
  for each row execute function public.handle_operator_signup();

create function public.review_operator_access(
  p_profile_id uuid,
  p_decision text,
  p_branch_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner public.profiles;
  v_target public.profiles;
  v_branch_id uuid;
begin
  v_owner := public.current_profile();
  if v_owner.id is null or v_owner.role <> 'owner' then raise exception 'owner_required'; end if;
  if p_decision not in ('approve', 'reject', 'deactivate', 'reactivate') then raise exception 'invalid_decision'; end if;
  select * into v_target from public.profiles p
  where p.id = p_profile_id and p.organization_id = v_owner.organization_id and p.role = 'branch_operator'
  for update;
  if not found then raise exception 'operator_not_found'; end if;

  if p_decision in ('approve', 'reactivate') then
    v_branch_id := coalesce(p_branch_id, v_target.branch_id);
    if not exists (
      select 1 from public.branches b
      where b.id = v_branch_id and b.organization_id = v_owner.organization_id and b.is_active
    ) then raise exception 'authorized_branch_required'; end if;
    if exists (
      select 1 from public.profiles p
      where p.branch_id = v_branch_id and p.role = 'branch_operator' and p.is_active and p.id <> p_profile_id
    ) then raise exception 'branch_already_has_active_operator'; end if;
    update public.profiles
    set is_active = true, approval_status = 'approved', branch_id = v_branch_id, updated_at = now()
    where id = p_profile_id;
    update public.user_branch_assignments set ended_at = now()
    where profile_id = p_profile_id and ended_at is null;
    insert into public.user_branch_assignments (organization_id, profile_id, branch_id, assigned_by)
    values (v_owner.organization_id, p_profile_id, v_branch_id, v_owner.id);
  elsif p_decision = 'reject' then
    update public.profiles set is_active = false, approval_status = 'rejected', updated_at = now()
    where id = p_profile_id;
  else
    update public.profiles set is_active = false, updated_at = now() where id = p_profile_id;
    update public.user_branch_assignments set ended_at = now()
    where profile_id = p_profile_id and ended_at is null;
  end if;

  insert into public.audit_logs (organization_id, actor_id, actor_role, branch_id, action, entity_type, entity_id)
  values (v_owner.organization_id, v_owner.id, 'owner', v_target.branch_id,
    'operator_' || p_decision, 'profile', p_profile_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Stock-out thresholds and alerts (both roles may set thresholds in their scope)
-- ---------------------------------------------------------------------------
create table public.stock_thresholds (
  branch_id uuid not null references public.branches(id),
  product_id uuid not null references public.products(id),
  organization_id uuid not null references public.organizations(id),
  min_quantity numeric(14, 3) not null check (min_quantity >= 0),
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now(),
  primary key (branch_id, product_id)
);
alter table public.stock_thresholds enable row level security;
create policy "members read authorized thresholds"
  on public.stock_thresholds for select to authenticated
  using (
    organization_id = public.my_organization_id()
    and (public.is_owner() or branch_id = (public.current_profile()).branch_id)
  );
revoke insert, update, delete on public.stock_thresholds from anon, authenticated;

create function public.set_stock_threshold(p_branch_id uuid, p_product_id uuid, p_min_quantity numeric)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_branch_id uuid;
begin
  v_profile := public.current_profile();
  if v_profile.id is null then raise exception 'active_profile_required'; end if;
  if p_min_quantity < 0 then raise exception 'threshold_must_not_be_negative'; end if;
  v_branch_id := case when v_profile.role = 'owner' then p_branch_id else v_profile.branch_id end;
  if v_branch_id is null or not exists (
    select 1 from public.branches b
    where b.id = v_branch_id and b.organization_id = v_profile.organization_id and b.is_active
  ) then raise exception 'authorized_branch_required'; end if;
  if not exists (
    select 1 from public.products p where p.id = p_product_id and p.organization_id = v_profile.organization_id
  ) then raise exception 'product_not_found'; end if;
  insert into public.stock_thresholds (branch_id, product_id, organization_id, min_quantity, updated_by)
  values (v_branch_id, p_product_id, v_profile.organization_id, p_min_quantity, v_profile.id)
  on conflict (branch_id, product_id)
  do update set min_quantity = excluded.min_quantity, updated_by = excluded.updated_by, updated_at = now();
end;
$$;

create function public.get_stock_levels(p_branch_id uuid default null)
returns table (
  product_id uuid,
  product_name text,
  sku text,
  branch_id uuid,
  branch_name text,
  unit_abbreviation text,
  available numeric,
  minimum numeric,
  suggested_reorder numeric,
  warehouse_available numeric,
  status text
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_scope uuid;
begin
  v_profile := public.current_profile();
  if v_profile.id is null then raise exception 'active_profile_required'; end if;
  v_scope := case when v_profile.role = 'owner' then p_branch_id else v_profile.branch_id end;
  return query
  with levels as (
    select p.id as pid, p.name as pname, p.sku as psku, b.id as bid, b.name as bname,
      coalesce((
        select um.abbreviation from public.product_units pu
        join public.units_of_measure um on um.id = pu.unit_id
        where pu.product_id = p.id and pu.is_base_unit limit 1
      ), '') as abbr,
      coalesce(sb.quantity, 0) as qty,
      coalesce(st.min_quantity, p.reorder_level) as min_qty,
      coalesce((
        select wsb.quantity from public.inventory_locations wl
        join public.stock_balances wsb on wsb.location_id = wl.id and wsb.product_id = p.id
        where wl.organization_id = v_profile.organization_id and wl.location_type = 'warehouse'
      ), 0) as wh_qty
    from public.products p
    join public.branches b on b.organization_id = p.organization_id and b.is_active
    join public.inventory_locations il on il.branch_id = b.id and il.location_type = 'branch'
    left join public.stock_balances sb on sb.location_id = il.id and sb.product_id = p.id
    left join public.stock_thresholds st on st.branch_id = b.id and st.product_id = p.id
    where p.organization_id = v_profile.organization_id and p.is_active
      and (v_scope is null or b.id = v_scope)
  )
  select l.pid, l.pname, l.psku, l.bid, l.bname, l.abbr, l.qty, l.min_qty,
    greatest(l.min_qty * 2 - l.qty, 0), l.wh_qty,
    case when l.qty <= 0 then 'out' when l.min_qty > 0 and l.qty <= l.min_qty then 'low' else 'ok' end
  from levels l
  order by case when l.qty <= 0 then 0 when l.min_qty > 0 and l.qty <= l.min_qty then 1 else 2 end,
    l.pname, l.bname;
end;
$$;

-- ---------------------------------------------------------------------------
-- Products may now be created by branch operators (without cost visibility)
-- ---------------------------------------------------------------------------
create function public.create_product(
  p_branch_id uuid,
  p_name text,
  p_sku text,
  p_unit_name text,
  p_unit_abbreviation text,
  p_retail_price numeric,
  p_wholesale_price numeric,
  p_initial_quantity numeric,
  p_min_stock numeric default 0,
  p_unit_cost numeric default 0
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_branch_id uuid;
  v_cost numeric(14, 2);
  v_product_id uuid;
  v_measure_id uuid;
  v_product_unit_id uuid;
  v_location_id uuid;
  v_journal_id uuid;
begin
  v_profile := public.current_profile();
  if v_profile.id is null then raise exception 'active_profile_required'; end if;
  v_branch_id := case when v_profile.role = 'owner' then p_branch_id else v_profile.branch_id end;
  -- Operators never set purchase cost; it is established later by an Owner purchase record.
  v_cost := case when v_profile.role = 'owner' then p_unit_cost else 0 end;
  if v_branch_id is null or not exists (
    select 1 from public.branches b
    where b.id = v_branch_id and b.organization_id = v_profile.organization_id and b.is_active
  ) then raise exception 'authorized_branch_required'; end if;
  if p_retail_price <= 0 or p_wholesale_price <= 0 or v_cost < 0 or p_initial_quantity < 0 or p_min_stock < 0 then
    raise exception 'invalid_product_amount_or_quantity';
  end if;

  insert into public.units_of_measure (organization_id, name, abbreviation)
  values (v_profile.organization_id, trim(p_unit_name), lower(trim(p_unit_abbreviation)))
  on conflict (organization_id, abbreviation) do update set name = excluded.name
  returning id into v_measure_id;

  insert into public.products (organization_id, name, sku, reorder_level, created_by)
  values (v_profile.organization_id, trim(p_name), upper(trim(p_sku)), 0, v_profile.id)
  returning id into v_product_id;

  insert into public.product_units (organization_id, product_id, unit_id, conversion_factor, is_base_unit)
  values (v_profile.organization_id, v_product_id, v_measure_id, 1, true)
  returning id into v_product_unit_id;

  insert into public.branch_prices (
    organization_id, branch_id, product_id, unit_id, price_type, amount, created_by
  )
  select v_profile.organization_id, b.id, v_product_id, v_product_unit_id, prices.price_type, prices.amount, v_profile.id
  from public.branches b
  cross join (values ('retail'::text, p_retail_price), ('wholesale'::text, p_wholesale_price)) prices(price_type, amount)
  where b.organization_id = v_profile.organization_id and b.is_active;

  insert into public.product_costs (organization_id, product_id, unit_id, unit_cost, created_by)
  values (v_profile.organization_id, v_product_id, v_product_unit_id, v_cost, v_profile.id);

  if p_min_stock > 0 then
    insert into public.stock_thresholds (branch_id, product_id, organization_id, min_quantity, updated_by)
    values (v_branch_id, v_product_id, v_profile.organization_id, p_min_stock, v_profile.id);
  end if;

  select il.id into v_location_id from public.inventory_locations il
  where il.branch_id = v_branch_id and il.location_type = 'branch';
  if p_initial_quantity > 0 then
    insert into public.stock_balances (organization_id, location_id, product_id, quantity)
    values (v_profile.organization_id, v_location_id, v_product_id, p_initial_quantity);
    insert into public.stock_movements (
      organization_id, location_id, product_id, quantity_change, movement_type, created_by
    ) values (
      v_profile.organization_id, v_location_id, v_product_id, p_initial_quantity, 'opening_balance', v_profile.id
    );
    if v_cost > 0 then
      insert into public.financial_journals (
        organization_id, branch_id, reference_type, reference_id, description, created_by
      ) values (
        v_profile.organization_id, v_branch_id, 'opening_stock', v_product_id, 'Opening stock for ' || trim(p_name), v_profile.id
      ) returning id into v_journal_id;
      insert into public.financial_journal_entries (journal_id, account_code, debit, credit)
      values
        (v_journal_id, 'inventory', round(p_initial_quantity * v_cost, 2), 0),
        (v_journal_id, 'opening_equity', 0, round(p_initial_quantity * v_cost, 2));
    end if;
  end if;

  insert into public.audit_logs (organization_id, actor_id, actor_role, branch_id, action, entity_type, entity_id)
  values (v_profile.organization_id, v_profile.id, v_profile.role, v_branch_id, 'product_created', 'product', v_product_id);
  return v_product_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Suppliers and goods received (Owner only; drives weighted-average cost/profit)
-- ---------------------------------------------------------------------------
create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  name text not null check (length(trim(name)) between 2 and 160),
  contact_person text,
  phone text not null check (length(trim(phone)) >= 5),
  email text,
  address text,
  payment_terms text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, name)
);

create table public.supplier_purchases (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  supplier_id uuid not null references public.suppliers(id),
  product_id uuid not null references public.products(id),
  location_id uuid not null references public.inventory_locations(id),
  client_transaction_id uuid not null unique,
  quantity numeric(14, 3) not null check (quantity > 0),
  unit_cost numeric(14, 2) not null check (unit_cost >= 0),
  total_cost numeric(14, 2) not null check (total_cost >= 0),
  reference text,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);
create index supplier_purchases_supplier on public.supplier_purchases(supplier_id, created_at desc);
create index supplier_purchases_product on public.supplier_purchases(product_id, created_at desc);

alter table public.suppliers enable row level security;
alter table public.supplier_purchases enable row level security;
create policy "owners read suppliers"
  on public.suppliers for select to authenticated
  using (organization_id = public.my_organization_id() and public.is_owner());
create policy "owners read supplier purchases"
  on public.supplier_purchases for select to authenticated
  using (organization_id = public.my_organization_id() and public.is_owner());
revoke insert, update, delete on public.suppliers, public.supplier_purchases from anon, authenticated;

create function public.save_supplier(
  p_id uuid,
  p_name text,
  p_contact_person text,
  p_phone text,
  p_email text,
  p_address text,
  p_payment_terms text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_id uuid;
begin
  v_profile := public.current_profile();
  if v_profile.id is null or v_profile.role <> 'owner' then raise exception 'owner_required'; end if;
  if p_id is null then
    insert into public.suppliers (organization_id, name, contact_person, phone, email, address, payment_terms)
    values (v_profile.organization_id, trim(p_name), nullif(trim(p_contact_person), ''), trim(p_phone),
      nullif(trim(p_email), ''), nullif(trim(p_address), ''), nullif(trim(p_payment_terms), ''))
    returning id into v_id;
  else
    update public.suppliers s
    set name = trim(p_name), contact_person = nullif(trim(p_contact_person), ''), phone = trim(p_phone),
      email = nullif(trim(p_email), ''), address = nullif(trim(p_address), ''),
      payment_terms = nullif(trim(p_payment_terms), '')
    where s.id = p_id and s.organization_id = v_profile.organization_id
    returning s.id into v_id;
    if v_id is null then raise exception 'supplier_not_found'; end if;
  end if;
  insert into public.audit_logs (organization_id, actor_id, actor_role, action, entity_type, entity_id)
  values (v_profile.organization_id, v_profile.id, 'owner', 'supplier_saved', 'supplier', v_id);
  return v_id;
end;
$$;

create function public.record_purchase(
  p_supplier_id uuid,
  p_product_id uuid,
  p_branch_id uuid,
  p_quantity numeric,
  p_unit_cost numeric,
  p_reference text,
  p_client_transaction_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_location_id uuid;
  v_journal_branch uuid;
  v_unit_id uuid;
  v_old_qty numeric;
  v_old_cost numeric;
  v_new_cost numeric(14, 2);
  v_purchase_id uuid;
  v_journal_id uuid;
  v_total numeric(14, 2);
begin
  v_profile := public.current_profile();
  if v_profile.id is null or v_profile.role <> 'owner' then raise exception 'owner_required'; end if;
  if p_quantity <= 0 or p_unit_cost < 0 then raise exception 'invalid_product_amount_or_quantity'; end if;
  select sp.id into v_purchase_id from public.supplier_purchases sp
  where sp.client_transaction_id = p_client_transaction_id and sp.organization_id = v_profile.organization_id;
  if found then return v_purchase_id; end if;
  if not exists (
    select 1 from public.suppliers s where s.id = p_supplier_id and s.organization_id = v_profile.organization_id and s.is_active
  ) then raise exception 'supplier_not_found'; end if;

  select pu.id into v_unit_id from public.product_units pu
  join public.products p on p.id = pu.product_id
  where pu.product_id = p_product_id and pu.is_base_unit and p.organization_id = v_profile.organization_id;
  if v_unit_id is null then raise exception 'product_not_found'; end if;

  if p_branch_id is null then
    select il.id into v_location_id from public.inventory_locations il
    where il.organization_id = v_profile.organization_id and il.location_type = 'warehouse';
    select b.id into v_journal_branch from public.branches b
    where b.organization_id = v_profile.organization_id order by b.created_at limit 1;
  else
    select il.id into v_location_id from public.inventory_locations il
    where il.branch_id = p_branch_id and il.organization_id = v_profile.organization_id and il.location_type = 'branch';
    v_journal_branch := p_branch_id;
  end if;
  if v_location_id is null then raise exception 'authorized_branch_required'; end if;

  select coalesce(sum(sb.quantity), 0) into v_old_qty from public.stock_balances sb
  where sb.product_id = p_product_id and sb.organization_id = v_profile.organization_id;
  select pc.unit_cost into v_old_cost from public.product_costs pc
  where pc.product_id = p_product_id and pc.unit_id = v_unit_id;
  v_new_cost := case
    when v_old_qty <= 0 or v_old_cost is null then p_unit_cost
    else round((v_old_qty * v_old_cost + p_quantity * p_unit_cost) / (v_old_qty + p_quantity), 2)
  end;
  v_total := round(p_quantity * p_unit_cost, 2);

  insert into public.stock_balances (organization_id, location_id, product_id, quantity)
  values (v_profile.organization_id, v_location_id, p_product_id, p_quantity)
  on conflict (location_id, product_id)
  do update set quantity = public.stock_balances.quantity + excluded.quantity, updated_at = now();
  insert into public.stock_movements (
    organization_id, location_id, product_id, quantity_change, movement_type, created_by
  ) values (v_profile.organization_id, v_location_id, p_product_id, p_quantity, 'purchase', v_profile.id);

  insert into public.product_costs (organization_id, product_id, unit_id, unit_cost, created_by)
  values (v_profile.organization_id, p_product_id, v_unit_id, v_new_cost, v_profile.id)
  on conflict (product_id, unit_id) do update set unit_cost = excluded.unit_cost;

  insert into public.supplier_purchases (
    organization_id, supplier_id, product_id, location_id, client_transaction_id,
    quantity, unit_cost, total_cost, reference, created_by
  ) values (
    v_profile.organization_id, p_supplier_id, p_product_id, v_location_id, p_client_transaction_id,
    p_quantity, p_unit_cost, v_total, nullif(trim(p_reference), ''), v_profile.id
  ) returning id into v_purchase_id;

  if v_total > 0 then
    insert into public.financial_journals (
      organization_id, branch_id, reference_type, reference_id, description, created_by
    ) values (
      v_profile.organization_id, v_journal_branch, 'purchase', v_purchase_id, 'Goods received from supplier', v_profile.id
    ) returning id into v_journal_id;
    insert into public.financial_journal_entries (journal_id, account_code, debit, credit)
    values (v_journal_id, 'inventory', v_total, 0), (v_journal_id, 'accounts_payable', 0, v_total);
  end if;

  insert into public.audit_logs (organization_id, actor_id, actor_role, action, entity_type, entity_id, details)
  values (v_profile.organization_id, v_profile.id, 'owner', 'purchase_recorded', 'supplier_purchase', v_purchase_id,
    jsonb_build_object('quantity', p_quantity, 'unit_cost', p_unit_cost, 'new_average_cost', v_new_cost));
  return v_purchase_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Credit sales: no credit limit; a sale may be fully on credit (nothing paid)
-- ---------------------------------------------------------------------------
drop function public.owner_set_customer_credit_limit(uuid, numeric);

create or replace function public.create_sale(
  p_branch_id uuid,
  p_customer_id uuid,
  p_items jsonb,
  p_settlements jsonb,
  p_client_transaction_id uuid,
  p_due_date date default null
)
returns table (
  sale_id uuid,
  receipt_number text,
  total_amount numeric,
  amount_collected numeric,
  credit_amount numeric
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_branch_id uuid;
  v_location_id uuid;
  v_customer public.customers;
  v_sale_id uuid;
  v_receipt text;
  v_item jsonb;
  v_product_id uuid;
  v_unit_id uuid;
  v_quantity numeric(14, 3);
  v_factor numeric(14, 4);
  v_price numeric(14, 2);
  v_cost numeric(14, 2);
  v_line numeric(14, 2);
  v_total numeric(14, 2) := 0;
  v_collected numeric(14, 2) := 0;
  v_credit numeric(14, 2);
  v_existing public.sales;
  v_sale_item_id uuid;
  v_debt_id uuid;
  v_journal_id uuid;
  v_account text;
begin
  v_profile := public.current_profile();
  if v_profile.id is null then raise exception 'active_profile_required'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 100 then
    raise exception 'sale_requires_one_to_one_hundred_items';
  end if;
  if jsonb_typeof(p_settlements) <> 'array' then raise exception 'settlements_must_be_an_array'; end if;

  v_branch_id := case when v_profile.role = 'owner' then p_branch_id else v_profile.branch_id end;
  if v_branch_id is null or not exists (
    select 1 from public.branches b
    where b.id = v_branch_id and b.organization_id = v_profile.organization_id and b.is_active
  ) then raise exception 'authorized_branch_required'; end if;

  select il.id into v_location_id from public.inventory_locations il
  where il.branch_id = v_branch_id and il.location_type = 'branch' and il.is_active;
  if v_location_id is null then raise exception 'branch_inventory_location_missing'; end if;

  select coalesce(sum((s->>'amount')::numeric), 0)::numeric(14, 2)
    into v_collected
  from jsonb_array_elements(p_settlements) s
  where s ? 'amount';
  if exists (
    select 1 from jsonb_array_elements(p_settlements) s
    where (s->>'method') not in ('cash', 'bank_transfer', 'mpesa', 'mixx_by_yas', 'airtel_money', 'halopesa', 'other')
      or coalesce((s->>'amount')::numeric, 0) <= 0
  ) then raise exception 'invalid_external_settlement'; end if;

  for v_item in
    select value from jsonb_array_elements(p_items)
    order by (value->>'product_id')::uuid, (value->>'unit_id')::uuid
  loop
    v_product_id := (v_item->>'product_id')::uuid;
    v_unit_id := (v_item->>'unit_id')::uuid;
    v_quantity := (v_item->>'quantity')::numeric;
    if v_quantity <= 0 then raise exception 'quantity_must_be_positive'; end if;

    select pu.conversion_factor, coalesce(bp.amount, 0)
      into v_factor, v_price
    from public.product_units pu
    join public.products p on p.id = pu.product_id and p.is_active
    left join public.branch_prices bp on bp.product_id = pu.product_id
      and bp.unit_id = pu.id and bp.branch_id = v_branch_id
      and bp.price_type = 'retail' and bp.effective_to is null
    where pu.product_id = v_product_id and pu.id = v_unit_id and pu.is_sellable
      and p.organization_id = v_profile.organization_id;
    if not found or v_price <= 0 then raise exception 'product_or_active_price_not_found'; end if;
    if mod(v_quantity * 1000, 1000) <> 0 and not exists (
      select 1 from public.products p where p.id = v_product_id and p.allows_fractional_quantity
    ) then raise exception 'fractional_quantity_not_allowed'; end if;

    v_line := round(v_quantity * v_price, 2);
    v_total := v_total + v_line;
  end loop;

  if v_collected > v_total then raise exception 'collections_exceed_sale_total'; end if;
  v_credit := v_total - v_collected;
  if v_credit > 0 and p_customer_id is null then raise exception 'customer_required_for_credit'; end if;
  if v_credit > 0 then
    select * into v_customer from public.customers c
    where c.id = p_customer_id and c.organization_id = v_profile.organization_id and c.is_active
    for update;
    if not found then raise exception 'active_customer_required_for_credit'; end if;
  end if;

  select * into v_existing from public.sales s
  where s.client_transaction_id = p_client_transaction_id;
  if found then
    if v_existing.branch_id <> v_branch_id or v_existing.created_by <> v_profile.id then
      raise exception 'transaction_id_already_used';
    end if;
    return query select v_existing.id, v_existing.receipt_number, v_existing.total_amount,
      v_existing.amount_collected, v_existing.credit_amount;
    return;
  end if;

  v_receipt := 'SL-' || to_char(now() at time zone 'Africa/Dar_es_Salaam', 'YYMMDD') || '-' ||
    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  insert into public.sales (
    organization_id, branch_id, receipt_number, client_transaction_id, customer_id,
    created_by, total_amount, amount_collected, credit_amount, due_date
  ) values (
    v_profile.organization_id, v_branch_id, v_receipt, p_client_transaction_id, p_customer_id,
    v_profile.id, v_total, v_collected, v_credit, case when v_credit > 0 then p_due_date else null end
  ) returning id into v_sale_id;

  insert into public.financial_journals (
    organization_id, branch_id, reference_type, reference_id, description, created_by
  ) values (
    v_profile.organization_id, v_branch_id, 'sale', v_sale_id, 'Sale ' || v_receipt, v_profile.id
  ) returning id into v_journal_id;

  for v_item in
    select value from jsonb_array_elements(p_items)
    order by (value->>'product_id')::uuid, (value->>'unit_id')::uuid
  loop
    v_product_id := (v_item->>'product_id')::uuid;
    v_unit_id := (v_item->>'unit_id')::uuid;
    v_quantity := (v_item->>'quantity')::numeric;

    select pu.conversion_factor, bp.amount
      into v_factor, v_price
    from public.product_units pu
    join public.branch_prices bp on bp.product_id = pu.product_id and bp.unit_id = pu.id
      and bp.branch_id = v_branch_id and bp.price_type = 'retail' and bp.effective_to is null
    where pu.product_id = v_product_id and pu.id = v_unit_id and pu.is_sellable;
    v_line := round(v_quantity * v_price, 2);

    perform 1 from public.stock_balances sb
    where sb.location_id = v_location_id and sb.product_id = v_product_id
    for update;
    if not found then raise exception 'insufficient_stock'; end if;
    update public.stock_balances sb
    set quantity = sb.quantity - (v_quantity * v_factor), updated_at = now()
    where sb.location_id = v_location_id and sb.product_id = v_product_id
      and sb.quantity >= (v_quantity * v_factor);
    if not found then raise exception 'insufficient_stock'; end if;

    insert into public.sale_items (
      sale_id, product_id, unit_id, quantity, conversion_factor, base_quantity, unit_price, line_total
    ) values (
      v_sale_id, v_product_id, v_unit_id, v_quantity, v_factor, v_quantity * v_factor, v_price, v_line
    ) returning id into v_sale_item_id;
    select pc.unit_cost into v_cost from public.product_costs pc
    where pc.product_id = v_product_id and pc.unit_id = v_unit_id;
    if not found then raise exception 'product_cost_not_configured'; end if;
    insert into public.sale_item_costs (sale_item_id, unit_cost, total_cost)
    values (v_sale_item_id, v_cost, round(v_cost * v_quantity, 2));
    insert into public.stock_movements (
      organization_id, location_id, product_id, quantity_change, movement_type, reference_id, created_by
    ) values (
      v_profile.organization_id, v_location_id, v_product_id, -(v_quantity * v_factor), 'sale', v_sale_id, v_profile.id
    );
    if v_cost > 0 then
      insert into public.financial_journal_entries (journal_id, account_code, debit, credit)
      values
        (v_journal_id, 'cost_of_goods_sold', round(v_cost * v_quantity, 2), 0),
        (v_journal_id, 'inventory', 0, round(v_cost * v_quantity, 2));
    end if;
  end loop;

  for v_item in select value from jsonb_array_elements(p_settlements)
  loop
    insert into public.sale_settlements (sale_id, method, amount, recorded_by)
    values (v_sale_id, (v_item->>'method')::public.settlement_method, (v_item->>'amount')::numeric, v_profile.id);
    v_account := case
      when v_item->>'method' = 'cash' then 'cash'
      when v_item->>'method' = 'bank_transfer' then 'bank'
      else 'mobile_money'
    end;
    insert into public.financial_journal_entries (journal_id, account_code, debit, credit)
    values (v_journal_id, v_account, (v_item->>'amount')::numeric, 0);
  end loop;

  if v_credit > 0 then
    insert into public.customer_debts (
      organization_id, customer_id, branch_id, sale_id, original_amount, outstanding_amount, due_date
    ) values (
      v_profile.organization_id, p_customer_id, v_branch_id, v_sale_id, v_credit, v_credit, p_due_date
    ) returning id into v_debt_id;
    insert into public.debt_transactions (
      organization_id, customer_id, branch_id, debt_id, sale_id, transaction_type, amount,
      balance_after, due_date, created_by
    ) values (
      v_profile.organization_id, p_customer_id, v_branch_id, v_debt_id, v_sale_id,
      'debt_added', v_credit,
      (select coalesce(sum(cd.outstanding_amount), 0) from public.customer_debts cd where cd.customer_id = p_customer_id),
      p_due_date, v_profile.id
    );
    insert into public.financial_journal_entries (journal_id, account_code, debit, credit)
    values (v_journal_id, 'accounts_receivable', v_credit, 0);
  end if;

  insert into public.financial_journal_entries (journal_id, account_code, debit, credit)
  values (v_journal_id, 'sales_revenue', 0, v_total);

  insert into public.audit_logs (
    organization_id, actor_id, actor_role, branch_id, action, entity_type, entity_id, details
  ) values (
    v_profile.organization_id, v_profile.id, v_profile.role, v_branch_id,
    'sale_completed', 'sale', v_sale_id,
    jsonb_build_object('receipt_number', v_receipt, 'total_amount', v_total, 'credit_amount', v_credit)
  );

  return query select v_sale_id, v_receipt, v_total, v_collected, v_credit;
end;
$$;

grant execute on function public.list_signup_branches() to anon, authenticated;
grant execute on function public.review_operator_access(uuid, text, uuid) to authenticated;
grant execute on function public.set_stock_threshold(uuid, uuid, numeric) to authenticated;
grant execute on function public.get_stock_levels(uuid) to authenticated;
grant execute on function public.create_product(uuid, text, text, text, text, numeric, numeric, numeric, numeric, numeric) to authenticated;
grant execute on function public.save_supplier(uuid, text, text, text, text, text, text) to authenticated;
grant execute on function public.record_purchase(uuid, uuid, uuid, numeric, numeric, text, uuid) to authenticated;
