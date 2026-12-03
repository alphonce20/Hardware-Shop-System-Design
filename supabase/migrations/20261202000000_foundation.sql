create extension if not exists pgcrypto;

create type public.app_role as enum ('owner', 'branch_operator');
create type public.settlement_method as enum (
  'cash',
  'bank_transfer',
  'mpesa',
  'mixx_by_yas',
  'airtel_money',
  'halopesa',
  'other'
);
create type public.sale_status as enum ('completed', 'reversed');

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 2 and 120),
  phone text,
  timezone text not null default 'Africa/Dar_es_Salaam',
  currency text not null default 'TZS' check (currency = 'TZS'),
  created_at timestamptz not null default now()
);

create table public.branches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  name text not null check (length(trim(name)) between 2 and 80),
  location text,
  phone text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, name),
  unique (id, organization_id)
);

create table public.inventory_locations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid,
  name text not null,
  location_type text not null check (location_type in ('branch', 'warehouse')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  foreign key (branch_id, organization_id) references public.branches(id, organization_id),
  check (
    (location_type = 'branch' and branch_id is not null)
    or (location_type = 'warehouse' and branch_id is null)
  )
);
create unique index inventory_locations_one_per_branch
  on public.inventory_locations(branch_id) where location_type = 'branch';
create unique index inventory_locations_one_warehouse_per_org
  on public.inventory_locations(organization_id) where location_type = 'warehouse';

create table public.profiles (
  id uuid primary key references auth.users(id),
  organization_id uuid not null references public.organizations(id),
  full_name text not null check (length(trim(full_name)) between 2 and 120),
  phone text,
  role public.app_role not null,
  branch_id uuid,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (branch_id, organization_id) references public.branches(id, organization_id),
  check (
    (role = 'owner' and branch_id is null)
    or (role = 'branch_operator' and branch_id is not null)
  )
);
create unique index profiles_one_owner_per_org
  on public.profiles(organization_id) where role = 'owner' and is_active;
create unique index profiles_one_active_operator_per_branch
  on public.profiles(branch_id) where role = 'branch_operator' and is_active;

create table public.user_branch_assignments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  profile_id uuid not null references public.profiles(id),
  branch_id uuid not null references public.branches(id),
  assigned_by uuid references public.profiles(id),
  assigned_at timestamptz not null default now(),
  ended_at timestamptz
);
create unique index user_branch_assignments_one_active_per_branch
  on public.user_branch_assignments(branch_id) where ended_at is null;
create index user_branch_assignments_history
  on public.user_branch_assignments(profile_id, assigned_at desc);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  name text not null,
  parent_id uuid references public.categories(id),
  created_at timestamptz not null default now(),
  unique (organization_id, name)
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  category_id uuid references public.categories(id),
  name text not null check (length(trim(name)) between 1 and 180),
  sku text not null,
  description text,
  allows_fractional_quantity boolean not null default false,
  reorder_level numeric(14, 3) not null default 0 check (reorder_level >= 0),
  is_active boolean not null default true,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, sku),
  unique (id, organization_id)
);
create index products_name_search on public.products using gin (to_tsvector('simple', name));

create table public.units_of_measure (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  name text not null,
  abbreviation text not null,
  unique (organization_id, abbreviation)
);

create table public.product_units (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  product_id uuid not null,
  unit_id uuid not null references public.units_of_measure(id),
  conversion_factor numeric(14, 4) not null check (conversion_factor > 0),
  is_base_unit boolean not null default false,
  is_sellable boolean not null default true,
  created_at timestamptz not null default now(),
  foreign key (product_id, organization_id) references public.products(id, organization_id),
  unique (product_id, unit_id)
);
create unique index product_units_one_base_unit
  on public.product_units(product_id) where is_base_unit;

create table public.branch_prices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  product_id uuid not null,
  unit_id uuid not null references public.product_units(id),
  price_type text not null check (price_type in ('retail', 'wholesale')),
  amount numeric(14, 2) not null check (amount >= 0),
  effective_from timestamptz not null default now(),
  effective_to timestamptz,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  foreign key (product_id, organization_id) references public.products(id, organization_id)
);
create unique index branch_prices_one_current_price
  on public.branch_prices(branch_id, product_id, unit_id, price_type)
  where effective_to is null;

create table public.product_costs (
  organization_id uuid not null references public.organizations(id),
  product_id uuid not null,
  unit_id uuid not null references public.product_units(id),
  unit_cost numeric(14, 2) not null check (unit_cost >= 0),
  effective_from timestamptz not null default now(),
  created_by uuid not null references public.profiles(id),
  primary key (product_id, unit_id),
  foreign key (product_id, organization_id) references public.products(id, organization_id)
);

create table public.stock_balances (
  organization_id uuid not null references public.organizations(id),
  location_id uuid not null references public.inventory_locations(id),
  product_id uuid not null,
  quantity numeric(14, 3) not null default 0 check (quantity >= 0),
  updated_at timestamptz not null default now(),
  primary key (location_id, product_id),
  foreign key (product_id, organization_id) references public.products(id, organization_id)
);

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  full_name text not null check (length(trim(full_name)) between 2 and 160),
  phone_normalized text,
  email text,
  address text,
  customer_type text not null default 'retail',
  credit_limit numeric(14, 2) not null default 0 check (credit_limit >= 0),
  is_active boolean not null default true,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);
create unique index customers_unique_phone_per_org
  on public.customers(organization_id, phone_normalized)
  where phone_normalized is not null;

create table public.sales (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  receipt_number text not null,
  client_transaction_id uuid not null,
  customer_id uuid references public.customers(id),
  created_by uuid not null references public.profiles(id),
  status public.sale_status not null default 'completed',
  total_amount numeric(14, 2) not null check (total_amount >= 0),
  amount_collected numeric(14, 2) not null check (amount_collected >= 0),
  credit_amount numeric(14, 2) not null check (credit_amount >= 0),
  due_date date,
  created_at timestamptz not null default now(),
  unique (organization_id, receipt_number),
  unique (client_transaction_id),
  check (total_amount = amount_collected + credit_amount)
);
create index sales_org_date on public.sales(organization_id, created_at desc);
create index sales_branch_date on public.sales(branch_id, created_at desc);

create table public.sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.sales(id),
  product_id uuid not null references public.products(id),
  unit_id uuid not null references public.product_units(id),
  quantity numeric(14, 3) not null check (quantity > 0),
  conversion_factor numeric(14, 4) not null check (conversion_factor > 0),
  base_quantity numeric(14, 3) not null check (base_quantity > 0),
  unit_price numeric(14, 2) not null check (unit_price >= 0),
  line_total numeric(14, 2) not null check (line_total >= 0)
);

create table public.sale_item_costs (
  sale_item_id uuid primary key references public.sale_items(id),
  unit_cost numeric(14, 2) not null check (unit_cost >= 0),
  total_cost numeric(14, 2) not null check (total_cost >= 0)
);

create table public.sale_settlements (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.sales(id),
  method public.settlement_method not null,
  amount numeric(14, 2) not null check (amount > 0),
  independently_verified boolean not null default false,
  recorded_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);

create table public.customer_debts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  customer_id uuid not null references public.customers(id),
  branch_id uuid not null references public.branches(id),
  sale_id uuid not null unique references public.sales(id),
  original_amount numeric(14, 2) not null check (original_amount > 0),
  outstanding_amount numeric(14, 2) not null check (outstanding_amount >= 0),
  due_date date,
  created_at timestamptz not null default now()
);
create index customer_debts_customer_open
  on public.customer_debts(customer_id, created_at) where outstanding_amount > 0;

create table public.debt_repayments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  client_transaction_id uuid not null unique,
  customer_id uuid not null references public.customers(id),
  receiving_branch_id uuid not null references public.branches(id),
  method public.settlement_method not null,
  amount numeric(14, 2) not null check (amount > 0),
  recorded_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);

create table public.debt_repayment_allocations (
  id uuid primary key default gen_random_uuid(),
  repayment_id uuid not null references public.debt_repayments(id),
  debt_id uuid not null references public.customer_debts(id),
  amount numeric(14, 2) not null check (amount > 0),
  unique (repayment_id, debt_id)
);

create table public.debt_transactions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  customer_id uuid not null references public.customers(id),
  branch_id uuid not null references public.branches(id),
  debt_id uuid not null references public.customer_debts(id),
  sale_id uuid references public.sales(id),
  transaction_type text not null check (
    transaction_type in ('debt_added', 'repayment_received', 'approved_adjustment', 'write_off', 'reversal')
  ),
  amount numeric(14, 2) not null check (amount > 0),
  balance_after numeric(14, 2) not null check (balance_after >= 0),
  status text not null default 'posted',
  due_date date,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);

create table public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  location_id uuid not null references public.inventory_locations(id),
  product_id uuid not null references public.products(id),
  quantity_change numeric(14, 3) not null check (quantity_change <> 0),
  movement_type text not null,
  reference_id uuid,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);
create index stock_movements_location_date
  on public.stock_movements(location_id, created_at desc);

create table public.financial_journals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  reference_type text not null,
  reference_id uuid not null,
  description text not null,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);

create table public.financial_journal_entries (
  id uuid primary key default gen_random_uuid(),
  journal_id uuid not null references public.financial_journals(id),
  account_code text not null,
  debit numeric(14, 2) not null default 0 check (debit >= 0),
  credit numeric(14, 2) not null default 0 check (credit >= 0),
  check ((debit > 0 and credit = 0) or (credit > 0 and debit = 0))
);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  actor_id uuid references public.profiles(id),
  actor_role public.app_role,
  branch_id uuid references public.branches(id),
  action text not null,
  entity_type text not null,
  entity_id uuid,
  reason text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_logs_org_date on public.audit_logs(organization_id, created_at desc);

create function public.current_profile()
returns public.profiles
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p from public.profiles p where p.id = auth.uid() and p.is_active;
$$;

create function public.is_owner()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.is_active and p.role = 'owner'
  );
$$;

create function public.my_organization_id()
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p.organization_id from public.profiles p
  where p.id = auth.uid() and p.is_active;
$$;

create function public.bootstrap_organization(
  p_name text,
  p_phone text,
  p_branch_names text[],
  p_owner_name text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid;
  v_branch_name text;
  v_branch_id uuid;
begin
  if auth.uid() is null then
    raise exception 'authentication_required';
  end if;
  if exists (select 1 from public.organizations) then
    raise exception 'organization_already_configured';
  end if;
  if exists (select 1 from auth.users u where u.id <> auth.uid()) then
    raise exception 'bootstrap_must_be_performed_by_first_owner';
  end if;
  if coalesce(array_length(p_branch_names, 1), 0) <> 3 then
    raise exception 'exactly_three_initial_branches_required';
  end if;
  if length(trim(p_owner_name)) < 2 or length(trim(p_owner_name)) > 120 then
    raise exception 'valid_owner_name_required';
  end if;
  if exists (
    select 1 from unnest(p_branch_names) as n
    where n is null or length(trim(n)) < 2 or length(trim(n)) > 80
  ) or (select count(distinct lower(trim(n))) from unnest(p_branch_names) as n) <> 3 then
    raise exception 'branch_names_must_be_unique_and_valid';
  end if;

  insert into public.organizations (name, phone)
  values (trim(p_name), nullif(trim(p_phone), ''))
  returning id into v_org_id;

  insert into public.profiles (id, organization_id, full_name, phone, role)
  select auth.uid(), v_org_id, trim(p_owner_name), nullif(trim(p_phone), ''), 'owner'
  from auth.users u where u.id = auth.uid();

  foreach v_branch_name in array p_branch_names loop
    insert into public.branches (organization_id, name)
    values (v_org_id, trim(v_branch_name))
    returning id into v_branch_id;
    insert into public.inventory_locations (organization_id, branch_id, name, location_type)
    values (v_org_id, v_branch_id, trim(v_branch_name), 'branch');
  end loop;

  insert into public.inventory_locations (organization_id, name, location_type)
  values (v_org_id, 'Central Warehouse', 'warehouse');

  insert into public.audit_logs (organization_id, actor_id, actor_role, action, entity_type, entity_id)
  values (v_org_id, auth.uid(), 'owner', 'organization_bootstrapped', 'organization', v_org_id);

  return v_org_id;
end;
$$;

create function public.get_sellable_products(
  p_search text default '',
  p_branch_id uuid default null,
  p_price_type text default 'retail'
)
returns table (
  product_id uuid,
  name text,
  sku text,
  unit_id uuid,
  unit_name text,
  conversion_factor numeric,
  retail_price numeric,
  wholesale_price numeric,
  available_quantity numeric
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
  if p_price_type not in ('retail', 'wholesale') then raise exception 'invalid_price_type'; end if;
  v_branch_id := case when v_profile.role = 'owner' then p_branch_id else v_profile.branch_id end;
  if v_branch_id is null or not exists (
    select 1 from public.branches b
    where b.id = v_branch_id and b.organization_id = v_profile.organization_id and b.is_active
  ) then raise exception 'authorized_branch_required'; end if;

  return query
  select p.id, p.name, p.sku, pu.id, um.abbreviation, pu.conversion_factor,
    max(bp.amount) filter (where bp.price_type = 'retail'),
    max(bp.amount) filter (where bp.price_type = 'wholesale'),
    coalesce((
      select sb.quantity / pu.conversion_factor
      from public.inventory_locations il
      join public.stock_balances sb on sb.location_id = il.id and sb.product_id = p.id
      where il.branch_id = v_branch_id
    ), 0)
  from public.products p
  join public.product_units pu on pu.product_id = p.id and pu.is_sellable
  join public.units_of_measure um on um.id = pu.unit_id
  left join public.branch_prices bp on bp.product_id = p.id
    and bp.unit_id = pu.id and bp.branch_id = v_branch_id and bp.effective_to is null
  where p.organization_id = v_profile.organization_id
    and p.is_active
    and (p_search = '' or p.name ilike '%' || p_search || '%' or p.sku ilike '%' || p_search || '%')
  group by p.id, p.name, p.sku, pu.id, um.abbreviation, pu.conversion_factor
  order by p.name
  limit 100;
end;
$$;

create function public.owner_create_product(
  p_branch_id uuid,
  p_name text,
  p_sku text,
  p_unit_name text,
  p_unit_abbreviation text,
  p_retail_price numeric,
  p_wholesale_price numeric,
  p_unit_cost numeric,
  p_initial_quantity numeric
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_product_id uuid;
  v_measure_id uuid;
  v_product_unit_id uuid;
  v_location_id uuid;
  v_journal_id uuid;
begin
  v_profile := public.current_profile();
  if v_profile.id is null or v_profile.role <> 'owner' then raise exception 'owner_required'; end if;
  if not exists (
    select 1 from public.branches b
    where b.id = p_branch_id and b.organization_id = v_profile.organization_id and b.is_active
  ) then raise exception 'authorized_branch_required'; end if;
  if p_retail_price <= 0 or p_wholesale_price <= 0 or p_unit_cost < 0 or p_initial_quantity < 0 then
    raise exception 'invalid_product_amount_or_quantity';
  end if;

  insert into public.units_of_measure (organization_id, name, abbreviation)
  values (v_profile.organization_id, trim(p_unit_name), lower(trim(p_unit_abbreviation)))
  on conflict (organization_id, abbreviation) do update set name = excluded.name
  returning id into v_measure_id;

  insert into public.products (
    organization_id, name, sku, created_by
  ) values (
    v_profile.organization_id, trim(p_name), upper(trim(p_sku)), v_profile.id
  ) returning id into v_product_id;

  insert into public.product_units (
    organization_id, product_id, unit_id, conversion_factor, is_base_unit
  ) values (v_profile.organization_id, v_product_id, v_measure_id, 1, true)
  returning id into v_product_unit_id;

  insert into public.branch_prices (
    organization_id, branch_id, product_id, unit_id, price_type, amount, created_by
  )
  select v_profile.organization_id, b.id, v_product_id, v_product_unit_id, prices.price_type, prices.amount, v_profile.id
  from public.branches b
  cross join (values ('retail'::text, p_retail_price), ('wholesale'::text, p_wholesale_price)) prices(price_type, amount)
  where b.organization_id = v_profile.organization_id and b.is_active;

  insert into public.product_costs (organization_id, product_id, unit_id, unit_cost, created_by)
  values (v_profile.organization_id, v_product_id, v_product_unit_id, p_unit_cost, v_profile.id);

  select il.id into v_location_id from public.inventory_locations il
  where il.branch_id = p_branch_id and il.location_type = 'branch';
  if p_initial_quantity > 0 then
    insert into public.stock_balances (organization_id, location_id, product_id, quantity)
    values (v_profile.organization_id, v_location_id, v_product_id, p_initial_quantity);
    insert into public.stock_movements (
      organization_id, location_id, product_id, quantity_change, movement_type, created_by
    ) values (
      v_profile.organization_id, v_location_id, v_product_id, p_initial_quantity, 'opening_balance', v_profile.id
    );
    insert into public.financial_journals (
      organization_id, branch_id, reference_type, reference_id, description, created_by
    ) values (
      v_profile.organization_id, p_branch_id, 'opening_stock', v_product_id, 'Opening stock for ' || trim(p_name), v_profile.id
    ) returning id into v_journal_id;
    insert into public.financial_journal_entries (journal_id, account_code, debit, credit)
    values
      (v_journal_id, 'inventory', round(p_initial_quantity * p_unit_cost, 2), 0),
      (v_journal_id, 'opening_equity', 0, round(p_initial_quantity * p_unit_cost, 2));
  end if;

  insert into public.audit_logs (
    organization_id, actor_id, actor_role, branch_id, action, entity_type, entity_id
  ) values (
    v_profile.organization_id, v_profile.id, v_profile.role, p_branch_id,
    'product_created', 'product', v_product_id
  );
  return v_product_id;
end;
$$;

create function public.register_customer(
  p_full_name text,
  p_phone text default null,
  p_email text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_customer_id uuid;
  v_phone text;
begin
  v_profile := public.current_profile();
  if v_profile.id is null then raise exception 'active_profile_required'; end if;
  v_phone := nullif(regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g'), '');
  if v_phone is not null and length(v_phone) < 9 then raise exception 'invalid_phone_number'; end if;
  insert into public.customers (
    organization_id, full_name, phone_normalized, email, created_by
  ) values (
    v_profile.organization_id, trim(p_full_name), v_phone, nullif(trim(p_email), ''), v_profile.id
  ) returning id into v_customer_id;
  insert into public.audit_logs (
    organization_id, actor_id, actor_role, branch_id, action, entity_type, entity_id
  ) values (
    v_profile.organization_id, v_profile.id, v_profile.role, v_profile.branch_id,
    'customer_registered', 'customer', v_customer_id
  );
  return v_customer_id;
end;
$$;

create function public.owner_set_customer_credit_limit(p_customer_id uuid, p_limit numeric)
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
  if p_limit < 0 then raise exception 'credit_limit_must_not_be_negative'; end if;
  update public.customers c set credit_limit = p_limit
  where c.id = p_customer_id and c.organization_id = v_profile.organization_id;
  if not found then raise exception 'customer_not_found'; end if;
  insert into public.audit_logs (
    organization_id, actor_id, actor_role, action, entity_type, entity_id, details
  ) values (
    v_profile.organization_id, v_profile.id, v_profile.role,
    'customer_credit_limit_changed', 'customer', p_customer_id,
    jsonb_build_object('credit_limit', p_limit)
  );
end;
$$;

create function public.record_debt_repayment(
  p_customer_id uuid,
  p_branch_id uuid,
  p_amount numeric,
  p_method public.settlement_method,
  p_client_transaction_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_branch_id uuid;
  v_repayment_id uuid;
  v_existing public.debt_repayments;
  v_debt record;
  v_remaining numeric(14, 2);
  v_allocation numeric(14, 2);
  v_journal_id uuid;
  v_account text;
begin
  v_profile := public.current_profile();
  if v_profile.id is null then raise exception 'active_profile_required'; end if;
  if p_amount <= 0 then raise exception 'repayment_amount_must_be_positive'; end if;
  v_branch_id := case when v_profile.role = 'owner' then p_branch_id else v_profile.branch_id end;
  if v_branch_id is null or not exists (
    select 1 from public.branches b
    where b.id = v_branch_id and b.organization_id = v_profile.organization_id and b.is_active
  ) then raise exception 'receiving_branch_required'; end if;

  select * into v_existing from public.debt_repayments r
  where r.client_transaction_id = p_client_transaction_id;
  if found then
    if v_existing.customer_id <> p_customer_id or v_existing.recorded_by <> v_profile.id then
      raise exception 'transaction_id_already_used';
    end if;
    return v_existing.id;
  end if;

  perform 1 from public.customers c
  where c.id = p_customer_id and c.organization_id = v_profile.organization_id
  for update;
  if not found then raise exception 'customer_not_found'; end if;
  if (select coalesce(sum(cd.outstanding_amount), 0) from public.customer_debts cd
      where cd.customer_id = p_customer_id) < p_amount then
    raise exception 'repayment_exceeds_outstanding_debt';
  end if;

  insert into public.debt_repayments (
    organization_id, client_transaction_id, customer_id, receiving_branch_id, method, amount, recorded_by
  ) values (
    v_profile.organization_id, p_client_transaction_id, p_customer_id, v_branch_id, p_method, p_amount, v_profile.id
  ) returning id into v_repayment_id;

  v_remaining := p_amount;
  for v_debt in
    select cd.id, cd.outstanding_amount, cd.sale_id
    from public.customer_debts cd
    where cd.customer_id = p_customer_id and cd.outstanding_amount > 0
    order by cd.created_at, cd.id
    for update
  loop
    exit when v_remaining = 0;
    v_allocation := least(v_debt.outstanding_amount, v_remaining);
    update public.customer_debts
    set outstanding_amount = outstanding_amount - v_allocation
    where id = v_debt.id;
    insert into public.debt_repayment_allocations (repayment_id, debt_id, amount)
    values (v_repayment_id, v_debt.id, v_allocation);
    insert into public.debt_transactions (
      organization_id, customer_id, branch_id, debt_id, sale_id, transaction_type, amount,
      balance_after, created_by
    ) values (
      v_profile.organization_id, p_customer_id, v_branch_id, v_debt.id,
      v_debt.sale_id, 'repayment_received', v_allocation,
      (select coalesce(sum(cd.outstanding_amount), 0) from public.customer_debts cd where cd.customer_id = p_customer_id),
      v_profile.id
    );
    v_remaining := v_remaining - v_allocation;
  end loop;

  insert into public.financial_journals (
    organization_id, branch_id, reference_type, reference_id, description, created_by
  ) values (
    v_profile.organization_id, v_branch_id, 'debt_repayment', v_repayment_id, 'Customer debt repayment', v_profile.id
  ) returning id into v_journal_id;
  v_account := case
    when p_method = 'cash' then 'cash'
    when p_method = 'bank_transfer' then 'bank'
    else 'mobile_money'
  end;
  insert into public.financial_journal_entries (journal_id, account_code, debit, credit)
  values
    (v_journal_id, v_account, p_amount, 0),
    (v_journal_id, 'accounts_receivable', 0, p_amount);

  insert into public.audit_logs (
    organization_id, actor_id, actor_role, branch_id, action, entity_type, entity_id, details
  ) values (
    v_profile.organization_id, v_profile.id, v_profile.role, v_branch_id,
    'debt_repayment_recorded', 'debt_repayment', v_repayment_id,
    jsonb_build_object('customer_id', p_customer_id, 'amount', p_amount, 'method', p_method)
  );
  return v_repayment_id;
end;
$$;

create function public.get_cross_branch_stock(p_search text default '')
returns table (
  product_id uuid,
  product_name text,
  sku text,
  location_name text,
  location_type text,
  quantity numeric,
  unit_abbreviation text,
  last_updated timestamptz
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
begin
  v_profile := public.current_profile();
  if v_profile.id is null then raise exception 'active_profile_required'; end if;
  return query
  select p.id, p.name, p.sku, il.name, il.location_type,
    sb.quantity, u.abbreviation, sb.updated_at
  from public.stock_balances sb
  join public.products p on p.id = sb.product_id and p.is_active
  join public.inventory_locations il on il.id = sb.location_id and il.is_active
  join public.product_units pu on pu.product_id = p.id and pu.is_base_unit
  join public.units_of_measure u on u.id = pu.unit_id
  where sb.organization_id = v_profile.organization_id
    and (p_search = '' or p.name ilike '%' || p_search || '%' or p.sku ilike '%' || p_search || '%')
  order by p.name, il.location_type, il.name;
end;
$$;

create function public.create_sale(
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
    if v_customer.credit_limit <= 0 then raise exception 'customer_has_no_credit_limit'; end if;
    if (
      select coalesce(sum(cd.outstanding_amount), 0)
      from public.customer_debts cd
      where cd.customer_id = p_customer_id
    ) + v_credit > v_customer.credit_limit then
      raise exception 'customer_credit_limit_exceeded';
    end if;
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
    v_profile.organization_id, v_branch_id, v_receipt, p_client_transaction_id,
    case when v_credit > 0 then p_customer_id else p_customer_id end,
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
    insert into public.financial_journal_entries (journal_id, account_code, debit, credit)
    values
      (v_journal_id, 'cost_of_goods_sold', round(v_cost * v_quantity, 2), 0),
      (v_journal_id, 'inventory', 0, round(v_cost * v_quantity, 2));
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
    organization_id, actor_id, actor_role, branch_id, action, entity_type, entity_id,
    details
  ) values (
    v_profile.organization_id, v_profile.id, v_profile.role, v_branch_id,
    'sale_completed', 'sale', v_sale_id,
    jsonb_build_object('receipt_number', v_receipt, 'total_amount', v_total, 'credit_amount', v_credit)
  );

  return query select v_sale_id, v_receipt, v_total, v_collected, v_credit;
end;
$$;

create function public.get_dashboard_summary(
  p_day date default (now() at time zone 'Africa/Dar_es_Salaam')::date,
  p_branch_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_branch_id uuid;
  v_start timestamptz;
  v_end timestamptz;
  v_sales numeric(14, 2);
  v_count integer;
  v_cash numeric(14, 2);
  v_mobile numeric(14, 2);
  v_bank numeric(14, 2);
  v_debt numeric(14, 2);
  v_outstanding numeric(14, 2);
  v_cogs numeric(14, 2);
begin
  v_profile := public.current_profile();
  if v_profile.id is null then raise exception 'active_profile_required'; end if;
  v_branch_id := case when v_profile.role = 'owner' then p_branch_id else v_profile.branch_id end;
  if v_branch_id is not null and not exists (
    select 1 from public.branches b where b.id = v_branch_id and b.organization_id = v_profile.organization_id
  ) then raise exception 'authorized_branch_required'; end if;
  v_start := p_day::timestamp at time zone 'Africa/Dar_es_Salaam';
  v_end := (p_day + 1)::timestamp at time zone 'Africa/Dar_es_Salaam';

  select coalesce(sum(s.total_amount), 0), count(*)
    into v_sales, v_count
  from public.sales s
  where s.organization_id = v_profile.organization_id and s.status = 'completed'
    and s.created_at >= v_start and s.created_at < v_end
    and (v_branch_id is null or s.branch_id = v_branch_id);

  select
    coalesce(sum(ss.amount) filter (where ss.method = 'cash'), 0),
    coalesce(sum(ss.amount) filter (where ss.method in ('mpesa', 'mixx_by_yas', 'airtel_money', 'halopesa')), 0),
    coalesce(sum(ss.amount) filter (where ss.method = 'bank_transfer'), 0)
  into v_cash, v_mobile, v_bank
  from public.sale_settlements ss
  join public.sales s on s.id = ss.sale_id
  where s.organization_id = v_profile.organization_id and s.status = 'completed'
    and s.created_at >= v_start and s.created_at < v_end
    and (v_branch_id is null or s.branch_id = v_branch_id);

  select coalesce(sum(cd.original_amount), 0) into v_debt
  from public.customer_debts cd
  where cd.organization_id = v_profile.organization_id
    and cd.created_at >= v_start and cd.created_at < v_end
    and (v_branch_id is null or cd.branch_id = v_branch_id);

  select coalesce(sum(cd.outstanding_amount), 0) into v_outstanding
  from public.customer_debts cd where cd.organization_id = v_profile.organization_id;

  if v_profile.role = 'owner' then
    select coalesce(sum(sic.total_cost), 0) into v_cogs
    from public.sale_item_costs sic
    join public.sale_items si on si.id = sic.sale_item_id
    join public.sales s on s.id = si.sale_id
    where s.organization_id = v_profile.organization_id and s.status = 'completed'
      and s.created_at >= v_start and s.created_at < v_end
      and (v_branch_id is null or s.branch_id = v_branch_id);
    return jsonb_build_object(
      'role', v_profile.role, 'sales_today', v_sales::text, 'transactions_today', v_count,
      'cash_collected_today', v_cash::text, 'mobile_collected_today', v_mobile::text,
      'bank_collected_today', v_bank::text, 'new_debt_today', v_debt::text,
      'outstanding_debt', v_outstanding::text, 'gross_profit_today', (v_sales - v_cogs)::text,
      'operating_expenses_today', null
    );
  end if;

  return jsonb_build_object(
    'role', v_profile.role, 'sales_today', v_sales::text, 'transactions_today', v_count,
    'cash_collected_today', v_cash::text, 'mobile_collected_today', v_mobile::text,
    'bank_collected_today', v_bank::text, 'new_debt_today', v_debt::text,
    'outstanding_debt', v_outstanding::text, 'gross_profit_today', null,
    'operating_expenses_today', null
  );
end;
$$;

alter table public.organizations enable row level security;
alter table public.branches enable row level security;
alter table public.inventory_locations enable row level security;
alter table public.profiles enable row level security;
alter table public.user_branch_assignments enable row level security;
alter table public.categories enable row level security;
alter table public.products enable row level security;
alter table public.units_of_measure enable row level security;
alter table public.product_units enable row level security;
alter table public.branch_prices enable row level security;
alter table public.product_costs enable row level security;
alter table public.stock_balances enable row level security;
alter table public.customers enable row level security;
alter table public.sales enable row level security;
alter table public.sale_items enable row level security;
alter table public.sale_item_costs enable row level security;
alter table public.sale_settlements enable row level security;
alter table public.customer_debts enable row level security;
alter table public.debt_repayments enable row level security;
alter table public.debt_repayment_allocations enable row level security;
alter table public.debt_transactions enable row level security;
alter table public.stock_movements enable row level security;
alter table public.financial_journals enable row level security;
alter table public.financial_journal_entries enable row level security;
alter table public.audit_logs enable row level security;

create policy "organization members read organization"
  on public.organizations for select to authenticated
  using (id = public.my_organization_id());
create policy "owner manages organization"
  on public.organizations for update to authenticated
  using (id = public.my_organization_id() and public.is_owner())
  with check (id = public.my_organization_id() and public.is_owner());
create policy "members read authorized branches"
  on public.branches for select to authenticated
  using (
    organization_id = public.my_organization_id()
    and (public.is_owner() or id = (public.current_profile()).branch_id)
  );
create policy "owner manages branches"
  on public.branches for all to authenticated
  using (organization_id = public.my_organization_id() and public.is_owner())
  with check (organization_id = public.my_organization_id() and public.is_owner());
create policy "members read locations"
  on public.inventory_locations for select to authenticated
  using (
    organization_id = public.my_organization_id()
    and (public.is_owner() or branch_id = (public.current_profile()).branch_id)
  );
create policy "users read own profile and owners read team"
  on public.profiles for select to authenticated
  using (
    organization_id = public.my_organization_id()
    and (id = auth.uid() or public.is_owner())
  );
create policy "owner manages profiles"
  on public.profiles for all to authenticated
  using (organization_id = public.my_organization_id() and public.is_owner())
  with check (organization_id = public.my_organization_id() and public.is_owner());
create policy "members read product catalog"
  on public.products for select to authenticated
  using (organization_id = public.my_organization_id());
create policy "owners manage product catalog"
  on public.products for all to authenticated
  using (organization_id = public.my_organization_id() and public.is_owner())
  with check (organization_id = public.my_organization_id() and public.is_owner());
create policy "members read product reference data"
  on public.categories for select to authenticated using (organization_id = public.my_organization_id());
create policy "members read units"
  on public.units_of_measure for select to authenticated using (organization_id = public.my_organization_id());
create policy "members read product units"
  on public.product_units for select to authenticated using (organization_id = public.my_organization_id());
create policy "members read authorized prices"
  on public.branch_prices for select to authenticated
  using (
    organization_id = public.my_organization_id()
    and (public.is_owner() or branch_id = (public.current_profile()).branch_id)
  );
create policy "owners read costs"
  on public.product_costs for select to authenticated
  using (organization_id = public.my_organization_id() and public.is_owner());
create policy "members read branch stock"
  on public.stock_balances for select to authenticated
  using (
    organization_id = public.my_organization_id()
    and (
      public.is_owner()
      or exists (
        select 1 from public.inventory_locations il
        where il.id = stock_balances.location_id and il.branch_id = (public.current_profile()).branch_id
      )
    )
  );
create policy "members read customer directory"
  on public.customers for select to authenticated
  using (organization_id = public.my_organization_id());
create policy "owner manages customers"
  on public.customers for all to authenticated
  using (organization_id = public.my_organization_id() and public.is_owner())
  with check (organization_id = public.my_organization_id() and public.is_owner());
create policy "members read authorized sales"
  on public.sales for select to authenticated
  using (
    organization_id = public.my_organization_id()
    and (public.is_owner() or branch_id = (public.current_profile()).branch_id)
  );
create policy "members read authorized sale details"
  on public.sale_items for select to authenticated
  using (exists (
    select 1 from public.sales s where s.id = sale_items.sale_id
      and s.organization_id = public.my_organization_id()
      and (public.is_owner() or s.branch_id = (public.current_profile()).branch_id)
  ));
create policy "members read authorized settlements"
  on public.sale_settlements for select to authenticated
  using (exists (
    select 1 from public.sales s where s.id = sale_settlements.sale_id
      and s.organization_id = public.my_organization_id()
      and (public.is_owner() or s.branch_id = (public.current_profile()).branch_id)
  ));
create policy "customers debts visible to organization"
  on public.customer_debts for select to authenticated
  using (organization_id = public.my_organization_id());
create policy "members read debt repayments"
  on public.debt_repayments for select to authenticated
  using (organization_id = public.my_organization_id());
create policy "members read repayment allocations"
  on public.debt_repayment_allocations for select to authenticated
  using (exists (
    select 1 from public.debt_repayments r
    where r.id = debt_repayment_allocations.repayment_id
      and r.organization_id = public.my_organization_id()
  ));
create policy "members read debt ledger"
  on public.debt_transactions for select to authenticated
  using (organization_id = public.my_organization_id());
create policy "members read authorized stock movements"
  on public.stock_movements for select to authenticated
  using (
    organization_id = public.my_organization_id()
    and (public.is_owner() or exists (
      select 1 from public.inventory_locations il
      where il.id = stock_movements.location_id and il.branch_id = (public.current_profile()).branch_id
    ))
  );
create policy "owners read financial journals"
  on public.financial_journals for select to authenticated
  using (organization_id = public.my_organization_id() and public.is_owner());
create policy "owners read journal entries"
  on public.financial_journal_entries for select to authenticated
  using (exists (
    select 1 from public.financial_journals j
    where j.id = financial_journal_entries.journal_id
      and j.organization_id = public.my_organization_id() and public.is_owner()
  ));
create policy "owners read audit logs"
  on public.audit_logs for select to authenticated
  using (organization_id = public.my_organization_id() and public.is_owner());

revoke insert, update, delete on public.sales, public.sale_items, public.sale_item_costs,
  public.sale_settlements, public.customer_debts, public.debt_transactions, public.stock_balances,
  public.debt_repayments, public.debt_repayment_allocations,
  public.stock_movements, public.financial_journals, public.financial_journal_entries, public.audit_logs
  from anon, authenticated;

grant execute on function public.bootstrap_organization(text, text, text[], text) to authenticated;
grant execute on function public.get_sellable_products(text, uuid, text) to authenticated;
grant execute on function public.get_dashboard_summary(date, uuid) to authenticated;
grant execute on function public.create_sale(uuid, uuid, jsonb, jsonb, uuid, date) to authenticated;
grant execute on function public.owner_create_product(uuid, text, text, text, text, numeric, numeric, numeric, numeric) to authenticated;
grant execute on function public.register_customer(text, text, text) to authenticated;
grant execute on function public.owner_set_customer_credit_limit(uuid, numeric) to authenticated;
grant execute on function public.record_debt_repayment(uuid, uuid, numeric, public.settlement_method, uuid) to authenticated;
grant execute on function public.get_cross_branch_stock(text) to authenticated;
