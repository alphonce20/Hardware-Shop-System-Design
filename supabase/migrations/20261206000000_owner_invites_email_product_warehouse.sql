-- Email-based shared-workspace accounts and warehouse-first product creation.

alter table public.organizations
  add column if not exists setup_completed boolean not null default true,
  add column if not exists setup_completed_at timestamptz;

update public.organizations
set setup_completed = true,
    setup_completed_at = coalesce(setup_completed_at, created_at)
where setup_completed is not true;

create table if not exists public.owner_invitations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  email text not null,
  full_name text not null,
  username text not null,
  normalized_username text not null,
  token_hash text not null unique,
  invited_by uuid not null references public.profiles(id),
  expires_at timestamptz not null default (now() + interval '7 days'),
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index if not exists owner_invitations_org_email
  on public.owner_invitations(organization_id, lower(email))
  where used_at is null;
create index if not exists owner_invitations_email
  on public.owner_invitations(lower(email), expires_at);

alter table public.owner_invitations enable row level security;
revoke insert, update, delete on public.owner_invitations from anon, authenticated;

create or replace function public.create_owner_invitation(
  p_full_name text,
  p_username text,
  p_email text
)
returns table(invitation_id uuid, activation_token text)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner public.profiles;
  v_username text;
  v_normalized text;
  v_email text;
  v_token text;
  v_hash text;
  v_id uuid;
begin
  v_owner := public.current_profile();
  if v_owner.id is null or v_owner.role <> 'owner' then
    raise exception 'owner_required';
  end if;
  v_email := lower(trim(coalesce(p_email, '')));
  v_username := trim(coalesce(p_username, ''));
  v_normalized := lower(regexp_replace(v_username, '[^a-z0-9._-]', '', 'g'));
  if length(trim(coalesce(p_full_name, ''))) < 2 then
    raise exception 'valid_full_name_required';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'valid_email_required';
  end if;
  if length(v_normalized) < 3 then
    raise exception 'valid_username_required';
  end if;
  if exists (
    select 1 from public.profiles p
    where p.organization_id = v_owner.organization_id
      and (lower(coalesce(p.email, '')) = v_email or p.normalized_username = v_normalized)
  ) or exists (
    select 1 from public.owner_invitations oi
    where oi.organization_id = v_owner.organization_id
      and oi.used_at is null
      and oi.expires_at > now()
      and (lower(oi.email) = v_email or oi.normalized_username = v_normalized)
  ) then
    raise exception 'owner_identity_already_exists';
  end if;

  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_hash := encode(digest(v_token, 'sha256'), 'hex');
  insert into public.owner_invitations (
    organization_id, email, full_name, username, normalized_username,
    token_hash, invited_by
  )
  values (
    v_owner.organization_id, v_email, trim(p_full_name), v_username, v_normalized,
    v_hash, v_owner.id
  )
  returning id into v_id;

  insert into public.audit_logs (
    organization_id, actor_id, actor_role, action, entity_type, entity_id, details
  )
  values (
    v_owner.organization_id, v_owner.id, 'owner', 'owner_invitation_created',
    'owner_invitation', v_id,
    jsonb_build_object('email', v_email, 'username', v_normalized)
  );

  return query select v_id, v_token;
end;
$$;

revoke execute on function public.create_owner_invitation(text, text, text) from public, anon;
grant execute on function public.create_owner_invitation(text, text, text) to authenticated;

-- Replace the signup trigger so email is the only credential for both roles.
create or replace function public.handle_operator_signup()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_signup_role text;
  v_branch_id uuid;
  v_org_id uuid;
  v_name text;
  v_username text;
  v_normalized_username text;
  v_email text;
  v_invitation public.owner_invitations;
  v_token_hash text;
begin
  v_signup_role := coalesce(new.raw_user_meta_data->>'signup_role', '');
  v_email := lower(trim(coalesce(new.email, '')));
  v_name := trim(coalesce(new.raw_user_meta_data->>'full_name', ''));
  v_username := nullif(trim(coalesce(new.raw_user_meta_data->>'username', '')), '');
  v_normalized_username := lower(regexp_replace(coalesce(v_username, ''), '[^a-z0-9._-]', '', 'g'));

  if v_signup_role = 'owner' then
    v_token_hash := encode(digest(trim(coalesce(new.raw_user_meta_data->>'invitation_token', '')), 'sha256'), 'hex');
    select * into v_invitation
    from public.owner_invitations oi
    where oi.token_hash = v_token_hash
      and oi.used_at is null
      and oi.expires_at > now()
      and lower(oi.email) = v_email
    for update;

    if v_invitation.id is null then
      raise exception 'invalid_owner_invitation';
    end if;
    if v_normalized_username = '' then
      v_normalized_username := v_invitation.normalized_username;
      v_username := v_invitation.username;
      v_name := v_invitation.full_name;
    end if;

    insert into public.profiles (
      id, organization_id, full_name, username, normalized_username, email, phone,
      role, branch_id, is_active, approval_status
    )
    values (
      new.id, v_invitation.organization_id, v_name, v_username, v_normalized_username,
      v_email, null, 'owner', null, true, 'approved'
    )
    on conflict (id) do update
    set organization_id = excluded.organization_id,
        full_name = excluded.full_name,
        username = excluded.username,
        normalized_username = excluded.normalized_username,
        email = excluded.email,
        phone = null,
        role = 'owner',
        branch_id = null,
        is_active = true,
        approval_status = 'approved',
        updated_at = now();

    insert into public.organization_memberships (
      organization_id, user_id, role, branch_id, status
    )
    values (v_invitation.organization_id, new.id, 'owner', null, 'active')
    on conflict (organization_id, user_id) do update
    set role = 'owner', branch_id = null, status = 'active', updated_at = now();

    update public.owner_invitations
    set used_at = now()
    where id = v_invitation.id;
    return new;
  end if;

  if v_signup_role <> 'branch_operator' then
    return new;
  end if;
  if v_email = '' then
    raise exception 'valid_email_required';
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
  if length(v_name) < 2 then
    return new;
  end if;
  insert into public.profiles (
    id, organization_id, full_name, username, normalized_username, email, phone,
    role, branch_id, is_active, approval_status
  )
  values (
    new.id, v_org_id, v_name, v_username, nullif(v_normalized_username, ''),
    v_email, null, 'branch_operator', v_branch_id, false, 'pending'
  )
  on conflict (id) do update
  set organization_id = excluded.organization_id,
      full_name = excluded.full_name,
      username = excluded.username,
      normalized_username = excluded.normalized_username,
      email = excluded.email,
      phone = null,
      role = 'branch_operator',
      branch_id = excluded.branch_id,
      is_active = false,
      approval_status = 'pending',
      updated_at = now();
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_operator on auth.users;
create trigger on_auth_user_created_operator
  after insert on auth.users
  for each row execute function public.handle_operator_signup();

create or replace function public.create_product(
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
  v_location_id uuid;
  v_audit_branch_id uuid;
  v_cost numeric(14, 2);
  v_product_id uuid;
  v_measure_id uuid;
  v_product_unit_id uuid;
begin
  v_profile := public.current_profile();
  if v_profile.id is null then
    raise exception 'active_profile_required';
  end if;
  v_cost := case when v_profile.role = 'owner' then p_unit_cost else 0 end;
  if p_retail_price <= 0 or p_wholesale_price <= 0 or v_cost < 0
     or p_initial_quantity < 0 or p_min_stock < 0 then
    raise exception 'invalid_product_amount_or_quantity';
  end if;

  if v_profile.role = 'owner' then
    select il.id into v_location_id
    from public.inventory_locations il
    where il.organization_id = v_profile.organization_id
      and il.location_type = 'warehouse'
      and il.is_active
    limit 1;
    v_audit_branch_id := null;
  else
    select il.id into v_location_id
    from public.inventory_locations il
    where il.organization_id = v_profile.organization_id
      and il.branch_id = v_profile.branch_id
      and il.location_type = 'branch'
      and il.is_active
    limit 1;
    v_audit_branch_id := v_profile.branch_id;
  end if;
  if v_location_id is null then
    raise exception 'authorized_location_required';
  end if;

  insert into public.units_of_measure (organization_id, name, abbreviation)
  values (v_profile.organization_id, trim(p_unit_name), lower(trim(p_unit_abbreviation)))
  on conflict (organization_id, abbreviation) do update set name = excluded.name
  returning id into v_measure_id;

  insert into public.products (
    organization_id, name, sku, reorder_level, created_by
  )
  values (
    v_profile.organization_id, trim(p_name), upper(trim(p_sku)),
    p_min_stock, v_profile.id
  )
  returning id into v_product_id;

  insert into public.product_units (
    organization_id, product_id, unit_id, conversion_factor, is_base_unit
  )
  values (
    v_profile.organization_id, v_product_id, v_measure_id, 1, true
  )
  returning id into v_product_unit_id;

  insert into public.branch_prices (
    organization_id, branch_id, product_id, unit_id, price_type, amount, created_by
  )
  select v_profile.organization_id, b.id, v_product_id, v_product_unit_id,
         prices.price_type, prices.amount, v_profile.id
  from public.branches b
  cross join (
    values ('retail'::text, p_retail_price),
           ('wholesale'::text, p_wholesale_price)
  ) prices(price_type, amount)
  where b.organization_id = v_profile.organization_id and b.is_active;

  insert into public.product_costs (
    organization_id, product_id, unit_id, unit_cost, created_by
  )
  values (
    v_profile.organization_id, v_product_id, v_product_unit_id, v_cost, v_profile.id
  );

  if p_initial_quantity > 0 then
    insert into public.stock_balances (
      organization_id, location_id, product_id, quantity
    )
    values (
      v_profile.organization_id, v_location_id, v_product_id, p_initial_quantity
    )
    on conflict (location_id, product_id)
    do update set quantity = public.stock_balances.quantity + excluded.quantity,
                  updated_at = now();

    insert into public.stock_movements (
      organization_id, location_id, product_id, quantity_change,
      movement_type, created_by
    )
    values (
      v_profile.organization_id, v_location_id, v_product_id,
      p_initial_quantity, 'opening_balance', v_profile.id
    );
  end if;

  insert into public.audit_logs (
    organization_id, actor_id, actor_role, branch_id,
    action, entity_type, entity_id, details
  )
  values (
    v_profile.organization_id, v_profile.id, v_profile.role, v_audit_branch_id,
    'product_created', 'product', v_product_id,
    jsonb_build_object(
      'initial_quantity', p_initial_quantity,
      'location', case when v_profile.role = 'owner' then 'central_warehouse' else 'assigned_branch' end
    )
  );
  return v_product_id;
end;
$$;

grant execute on function public.create_owner_invitation(text, text, text) to authenticated;
grant execute on function public.create_product(uuid, text, text, text, text, numeric, numeric, numeric, numeric, numeric) to authenticated;

create or replace function public.bootstrap_organization(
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
  v_email text;
  v_username text;
  v_normalized text;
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

  select lower(trim(coalesce(email, '')))
  into v_email
  from auth.users
  where id = auth.uid();
  v_username := split_part(v_email, '@', 1);
  v_normalized := lower(regexp_replace(v_username, '[^a-z0-9._-]', '', 'g'));

  insert into public.organizations (
    name, phone, setup_completed, setup_completed_at
  )
  values (
    trim(p_name), nullif(trim(p_phone), ''),
    true, now()
  )
  returning id into v_org_id;

  insert into public.profiles (
    id, organization_id, full_name, username, normalized_username,
    email, phone, role, branch_id, is_active, approval_status
  )
  values (
    auth.uid(), v_org_id, trim(p_owner_name),
    v_username, v_normalized, nullif(v_email, ''),
    nullif(trim(p_phone), ''), 'owner', null, true, 'approved'
  );

  insert into public.organization_memberships (
    organization_id, user_id, role, branch_id, status
  )
  values (v_org_id, auth.uid(), 'owner', null, 'active');

  foreach v_branch_name in array p_branch_names loop
    insert into public.branches (organization_id, name)
    values (v_org_id, trim(v_branch_name))
    returning id into v_branch_id;
    insert into public.inventory_locations (
      organization_id, branch_id, name, location_type
    )
    values (
      v_org_id, v_branch_id, trim(v_branch_name), 'branch'
    );
  end loop;

  insert into public.inventory_locations (
    organization_id, name, location_type
  )
  values (v_org_id, 'Central Warehouse', 'warehouse');

  insert into public.audit_logs (
    organization_id, actor_id, actor_role, action, entity_type, entity_id
  )
  values (
    v_org_id, auth.uid(), 'owner',
    'organization_bootstrapped', 'organization', v_org_id
  );

  return v_org_id;
end;
$$;

grant execute on function public.bootstrap_organization(text, text, text[], text) to authenticated;
