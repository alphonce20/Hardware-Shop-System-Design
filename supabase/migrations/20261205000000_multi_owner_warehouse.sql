-- Shared-company and warehouse-distribution upgrade

alter table public.organizations
  add column if not exists logo_url text,
  add column if not exists email text,
  add column if not exists address text,
  add column if not exists setup_completed boolean not null default false,
  add column if not exists setup_completed_at timestamptz,
  add column if not exists updated_at timestamptz not null default now();

alter table public.profiles
  add column if not exists username text,
  add column if not exists normalized_username text,
  add column if not exists email text;

update public.profiles
set normalized_username = lower(regexp_replace(trim(coalesce(username, split_part(coalesce(email, ''), '@', 1))), '\s+', '', 'g'))
where normalized_username is null and coalesce(username, email) is not null;

create unique index if not exists profiles_unique_normalized_username
  on public.profiles(normalized_username)
  where normalized_username is not null;
create index if not exists profiles_email_lookup on public.profiles(email) where email is not null;
create index if not exists profiles_phone_lookup on public.profiles(phone) where phone is not null;

drop index if exists public.profiles_one_owner_per_org;

create table if not exists public.organization_memberships (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  user_id uuid not null references public.profiles(id),
  role public.app_role not null,
  branch_id uuid,
  status text not null default 'active' check (status in ('active', 'inactive')),
  joined_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, user_id),
  foreign key (branch_id, organization_id) references public.branches(id, organization_id),
  check ((role = 'owner' and branch_id is null) or (role = 'branch_operator' and branch_id is not null))
);

insert into public.organization_memberships (
  organization_id, user_id, role, branch_id, status
)
select p.organization_id, p.id, p.role, p.branch_id,
       case when p.is_active then 'active' else 'inactive' end
from public.profiles p
on conflict (organization_id, user_id) do update
set role = excluded.role,
    branch_id = excluded.branch_id,
    status = excluded.status,
    updated_at = now();

create table if not exists public.stock_transfers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  source_location_id uuid not null references public.inventory_locations(id),
  destination_location_id uuid not null references public.inventory_locations(id),
  transfer_reference text not null,
  status text not null default 'draft'
    check (status in ('draft', 'dispatched', 'partially_received', 'received', 'cancelled')),
  created_by uuid not null references public.profiles(id),
  dispatched_by uuid references public.profiles(id),
  dispatched_at timestamptz,
  received_by uuid references public.profiles(id),
  received_at timestamptz,
  notes text,
  client_transaction_id uuid not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.stock_transfer_items (
  id uuid primary key default gen_random_uuid(),
  transfer_id uuid not null references public.stock_transfers(id) on delete cascade,
  product_id uuid not null references public.products(id),
  requested_quantity numeric(14, 3) not null check (requested_quantity > 0),
  dispatched_quantity numeric(14, 3) not null default 0 check (dispatched_quantity >= 0),
  received_quantity numeric(14, 3) not null default 0 check (received_quantity >= 0),
  damaged_quantity numeric(14, 3) not null default 0 check (damaged_quantity >= 0),
  missing_quantity numeric(14, 3) not null default 0 check (missing_quantity >= 0)
);

create index if not exists stock_transfers_org_status on public.stock_transfers(organization_id, status);
create index if not exists stock_transfers_destination on public.stock_transfers(destination_location_id, status);
create index if not exists stock_transfer_items_transfer on public.stock_transfer_items(transfer_id);

alter table public.stock_transfers enable row level security;
alter table public.stock_transfer_items enable row level security;

drop policy if exists "owner reads stock transfers" on public.stock_transfers;
create policy "owner reads stock transfers"
  on public.stock_transfers for select to authenticated
  using (organization_id = public.my_organization_id() and public.is_owner());

drop policy if exists "operator reads assigned stock transfers" on public.stock_transfers;
create policy "operator reads assigned stock transfers"
  on public.stock_transfers for select to authenticated
  using (
    organization_id = public.my_organization_id()
    and exists (
      select 1 from public.inventory_locations il
      where il.id = stock_transfers.destination_location_id
        and il.branch_id = (public.current_profile()).branch_id
    )
  );

drop policy if exists "members read transfer items" on public.stock_transfer_items;
create policy "members read transfer items"
  on public.stock_transfer_items for select to authenticated
  using (
    exists (
      select 1 from public.stock_transfers st
      where st.id = stock_transfer_items.transfer_id
        and (
          (st.organization_id = public.my_organization_id() and public.is_owner())
          or exists (
            select 1 from public.inventory_locations il
            where il.id = st.destination_location_id
              and il.branch_id = (public.current_profile()).branch_id
          )
        )
    )
  );

revoke insert, update, delete on public.stock_transfers from anon, authenticated;
revoke insert, update, delete on public.stock_transfer_items from anon, authenticated;

create or replace function public.resolve_login_identifier(p_identifier text)
returns table(identifier text, identifier_type text)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_normalized text;
  v_profile public.profiles;
begin
  v_normalized := lower(regexp_replace(trim(coalesce(p_identifier, '')), '\s+', '', 'g'));
  if v_normalized = '' then
    return;
  end if;

  select * into v_profile
  from public.profiles p
  where p.is_active
    and (
      (p.normalized_username = v_normalized)
      or (p.email is not null and lower(p.email) = v_normalized)
    )
  limit 1;

  if v_profile.id is null then
    return;
  end if;
  if v_profile.email is not null then
    return query select v_profile.email, 'email'::text;
  elsif v_profile.phone is not null then
    return query select v_profile.phone, 'phone'::text;
  end if;
end;
$$;
revoke execute on function public.resolve_login_identifier(text) from public;
grant execute on function public.resolve_login_identifier(text) to anon, authenticated;

create or replace function public.handle_operator_signup()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_branch_id uuid;
  v_org_id uuid;
  v_name text;
  v_username text;
  v_normalized_username text;
begin
  if coalesce(new.raw_user_meta_data->>'signup_role', '') <> 'branch_operator' then
    return new;
  end if;
  begin
    v_branch_id := (new.raw_user_meta_data->>'requested_branch_id')::uuid;
  exception when others then
    return new;
  end;
  select b.organization_id into v_org_id
  from public.branches b
  where b.id = v_branch_id and b.is_active;
  if v_org_id is null then
    return new;
  end if;
  v_name := trim(coalesce(new.raw_user_meta_data->>'full_name', ''));
  v_username := nullif(trim(coalesce(new.raw_user_meta_data->>'username', '')), '');
  v_normalized_username := lower(regexp_replace(coalesce(v_username, ''), '[^a-z0-9._-]', '', 'gi'));
  if length(v_name) < 2 then
    return new;
  end if;
  insert into public.profiles (
    id, organization_id, full_name, username, normalized_username, email, phone,
    role, branch_id, is_active, approval_status
  )
  values (
    new.id, v_org_id, v_name, v_username, nullif(v_normalized_username, ''),
    new.email, nullif(trim(coalesce(new.phone, new.raw_user_meta_data->>'phone')), ''),
    'branch_operator', v_branch_id, false, 'pending'
  )
  on conflict (id) do update
  set organization_id = excluded.organization_id,
      full_name = excluded.full_name,
      username = excluded.username,
      normalized_username = excluded.normalized_username,
      email = excluded.email,
      phone = excluded.phone,
      role = excluded.role,
      branch_id = excluded.branch_id,
      is_active = false,
      approval_status = 'pending',
      updated_at = now();
  return new;
end;
$$;

create or replace function public.create_stock_transfer(
  p_destination_branch_id uuid,
  p_items jsonb,
  p_notes text default null,
  p_client_transaction_id uuid default gen_random_uuid()
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_source_id uuid;
  v_destination_id uuid;
  v_transfer_id uuid;
  v_item jsonb;
  v_product_id uuid;
  v_quantity numeric;
  v_available numeric;
begin
  v_profile := public.current_profile();
  if v_profile.id is null or v_profile.role <> 'owner' then
    raise exception 'owner_required';
  end if;
  select id into v_source_id
  from public.inventory_locations
  where organization_id = v_profile.organization_id and location_type = 'warehouse' and is_active
  limit 1;
  select id into v_destination_id
  from public.inventory_locations
  where organization_id = v_profile.organization_id and branch_id = p_destination_branch_id and is_active
  limit 1;
  if v_source_id is null or v_destination_id is null then
    raise exception 'authorized_location_required';
  end if;

  select id into v_transfer_id
  from public.stock_transfers
  where client_transaction_id = p_client_transaction_id;
  if v_transfer_id is not null then
    return v_transfer_id;
  end if;

  insert into public.stock_transfers (
    organization_id, source_location_id, destination_location_id,
    transfer_reference, created_by, notes, client_transaction_id
  )
  values (
    v_profile.organization_id, v_source_id, v_destination_id,
    'TR-' || upper(substr(p_client_transaction_id::text, 1, 8)),
    v_profile.id, nullif(trim(coalesce(p_notes, '')), ''), p_client_transaction_id
  )
  returning id into v_transfer_id;

  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb))
  loop
    v_product_id := (v_item->>'product_id')::uuid;
    v_quantity := (v_item->>'quantity')::numeric;
    if v_quantity <= 0 then
      raise exception 'invalid_transfer_quantity';
    end if;
    select quantity into v_available
    from public.stock_balances
    where organization_id = v_profile.organization_id
      and location_id = v_source_id
      and product_id = v_product_id
    for update;
    if coalesce(v_available, 0) < v_quantity then
      raise exception 'insufficient_warehouse_stock';
    end if;
    insert into public.stock_transfer_items (transfer_id, product_id, requested_quantity)
    values (v_transfer_id, v_product_id, v_quantity);
  end loop;

  return v_transfer_id;
end;
$$;

create or replace function public.dispatch_stock_transfer(p_transfer_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_transfer public.stock_transfers;
  v_item public.stock_transfer_items;
  v_available numeric;
begin
  v_profile := public.current_profile();
  if v_profile.id is null or v_profile.role <> 'owner' then
    raise exception 'owner_required';
  end if;
  select * into v_transfer
  from public.stock_transfers
  where id = p_transfer_id and organization_id = v_profile.organization_id
  for update;
  if not found then
    raise exception 'transfer_not_found';
  end if;
  if v_transfer.status <> 'draft' then
    return;
  end if;

  for v_item in
    select * from public.stock_transfer_items where transfer_id = p_transfer_id
  loop
    select quantity into v_available
    from public.stock_balances
    where location_id = v_transfer.source_location_id and product_id = v_item.product_id
    for update;
    if coalesce(v_available, 0) < v_item.requested_quantity then
      raise exception 'insufficient_warehouse_stock';
    end if;
    update public.stock_balances
    set quantity = quantity - v_item.requested_quantity, updated_at = now()
    where location_id = v_transfer.source_location_id and product_id = v_item.product_id;
    update public.stock_transfer_items
    set dispatched_quantity = v_item.requested_quantity
    where id = v_item.id;
  end loop;

  update public.stock_transfers
  set status = 'dispatched', dispatched_by = v_profile.id, dispatched_at = now()
  where id = p_transfer_id;
end;
$$;

create or replace function public.receive_stock_transfer(
  p_transfer_id uuid,
  p_items jsonb,
  p_notes text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_transfer public.stock_transfers;
  v_item jsonb;
  v_item_record public.stock_transfer_items;
begin
  v_profile := public.current_profile();
  if v_profile.id is null or v_profile.role <> 'branch_operator' then
    raise exception 'operator_required';
  end if;
  select * into v_transfer
  from public.stock_transfers st
  where st.id = p_transfer_id
    and st.organization_id = v_profile.organization_id
    and exists (
      select 1 from public.inventory_locations il
      where il.id = st.destination_location_id and il.branch_id = v_profile.branch_id
    )
  for update;
  if not found then
    raise exception 'transfer_not_found';
  end if;
  if v_transfer.status in ('received', 'cancelled') then
    return;
  end if;

  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb))
  loop
    select * into v_item_record
    from public.stock_transfer_items
    where transfer_id = p_transfer_id and product_id = (v_item->>'product_id')::uuid
    for update;
    if not found then
      raise exception 'transfer_item_not_found';
    end if;
    update public.stock_transfer_items
    set received_quantity = coalesce((v_item->>'received_quantity')::numeric, 0),
        damaged_quantity = coalesce((v_item->>'damaged_quantity')::numeric, 0),
        missing_quantity = coalesce((v_item->>'missing_quantity')::numeric, 0)
    where id = v_item_record.id;

    insert into public.stock_balances (organization_id, location_id, product_id, quantity)
    values (
      v_transfer.organization_id,
      v_transfer.destination_location_id,
      v_item_record.product_id,
      coalesce((v_item->>'received_quantity')::numeric, 0)
    )
    on conflict (location_id, product_id)
    do update set quantity = public.stock_balances.quantity + excluded.quantity, updated_at = now();
  end loop;

  update public.stock_transfers
  set status = 'received', received_by = v_profile.id, received_at = now(), notes = coalesce(nullif(trim(coalesce(p_notes, '')), ''), notes)
  where id = p_transfer_id;
end;
$$;

grant execute on function public.create_stock_transfer(uuid, jsonb, text, uuid) to authenticated;
grant execute on function public.dispatch_stock_transfer(uuid) to authenticated;
grant execute on function public.receive_stock_transfer(uuid, jsonb, text) to authenticated;
