-- Reliable Owner/operator onboarding, immediate branch stock dispatch,
-- self-service profile editing and manual customer debt (Madeni).

-- ---------------------------------------------------------------------------
-- Owner invitations: pgcrypto lives in the "extensions" schema on Supabase, so
-- digest() was not visible to these functions. sha256() is built in.
-- ---------------------------------------------------------------------------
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

  -- Replace an expired, unused invitation for the same email.
  delete from public.owner_invitations oi
  where oi.organization_id = v_owner.organization_id
    and oi.used_at is null
    and lower(oi.email) = v_email;

  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_hash := encode(sha256(convert_to(v_token, 'UTF8')), 'hex');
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

-- An invited Owner proves the invitation with the secret token, so the new
-- account is confirmed and can sign in immediately.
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
    v_token_hash := encode(
      sha256(convert_to(trim(coalesce(new.raw_user_meta_data->>'invitation_token', '')), 'UTF8')),
      'hex'
    );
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
    end if;
    if length(v_name) < 2 then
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

    update auth.users
    set email_confirmed_at = coalesce(email_confirmed_at, now())
    where id = new.id;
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

-- Keep the sign-in email on the profile in step with the confirmed Auth email.
create or replace function public.sync_profile_email()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.profiles
  set email = lower(new.email), updated_at = now()
  where id = new.id and email is distinct from lower(new.email);
  return new;
end;
$$;

drop trigger if exists on_auth_user_email_changed on auth.users;
create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row
  when (new.email is not null and old.email is distinct from new.email)
  execute function public.sync_profile_email();

-- ---------------------------------------------------------------------------
-- Sign-in lookup: also resolve pending/deactivated accounts so they receive a
-- clear status message instead of "incorrect password".
-- ---------------------------------------------------------------------------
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
  where p.normalized_username = v_normalized
     or (p.email is not null and lower(p.email) = v_normalized)
  order by p.is_active desc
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

-- ---------------------------------------------------------------------------
-- Operator approval also confirms the email and keeps memberships in step.
-- ---------------------------------------------------------------------------
create or replace function public.review_operator_access(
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
    insert into public.organization_memberships (organization_id, user_id, role, branch_id, status)
    values (v_owner.organization_id, p_profile_id, 'branch_operator', v_branch_id, 'active')
    on conflict (organization_id, user_id) do update
    set role = 'branch_operator', branch_id = excluded.branch_id, status = 'active', updated_at = now();
    update auth.users
    set email_confirmed_at = coalesce(email_confirmed_at, now())
    where id = p_profile_id;
  elsif p_decision = 'reject' then
    update public.profiles set is_active = false, approval_status = 'rejected', updated_at = now()
    where id = p_profile_id;
    update public.organization_memberships set status = 'inactive', updated_at = now()
    where organization_id = v_owner.organization_id and user_id = p_profile_id;
  else
    update public.profiles set is_active = false, updated_at = now() where id = p_profile_id;
    update public.user_branch_assignments set ended_at = now()
    where profile_id = p_profile_id and ended_at is null;
    update public.organization_memberships set status = 'inactive', updated_at = now()
    where organization_id = v_owner.organization_id and user_id = p_profile_id;
  end if;

  insert into public.audit_logs (organization_id, actor_id, actor_role, branch_id, action, entity_type, entity_id)
  values (v_owner.organization_id, v_owner.id, 'owner', v_target.branch_id,
    'operator_' || p_decision, 'profile', p_profile_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Dispatch moves stock immediately: the warehouse decreases and the chosen
-- branch increases in one transaction, which also clears that branch's alert.
-- ---------------------------------------------------------------------------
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

    insert into public.stock_balances (organization_id, location_id, product_id, quantity)
    values (v_transfer.organization_id, v_transfer.destination_location_id, v_item.product_id, v_item.requested_quantity)
    on conflict (location_id, product_id)
    do update set quantity = public.stock_balances.quantity + excluded.quantity, updated_at = now();

    insert into public.stock_movements (
      organization_id, location_id, product_id, quantity_change, movement_type, reference_id, created_by
    )
    values
      (v_transfer.organization_id, v_transfer.source_location_id, v_item.product_id,
       -v_item.requested_quantity, 'transfer_out', v_transfer.id, v_profile.id),
      (v_transfer.organization_id, v_transfer.destination_location_id, v_item.product_id,
       v_item.requested_quantity, 'transfer_in', v_transfer.id, v_profile.id);

    update public.stock_transfer_items
    set dispatched_quantity = v_item.requested_quantity,
        received_quantity = v_item.requested_quantity
    where id = v_item.id;
  end loop;

  update public.stock_transfers
  set status = 'received', dispatched_by = v_profile.id, dispatched_at = now(),
      received_by = v_profile.id, received_at = now()
  where id = p_transfer_id;
end;
$$;

-- Complete transfers that were dispatched under the old receive-to-credit rule.
do $$
declare
  v_transfer public.stock_transfers;
  v_item public.stock_transfer_items;
begin
  for v_transfer in
    select * from public.stock_transfers where status in ('dispatched', 'partially_received') for update
  loop
    for v_item in
      select * from public.stock_transfer_items
      where transfer_id = v_transfer.id and dispatched_quantity > received_quantity
    loop
      insert into public.stock_balances (organization_id, location_id, product_id, quantity)
      values (v_transfer.organization_id, v_transfer.destination_location_id, v_item.product_id,
              v_item.dispatched_quantity - v_item.received_quantity)
      on conflict (location_id, product_id)
      do update set quantity = public.stock_balances.quantity + excluded.quantity, updated_at = now();
      insert into public.stock_movements (
        organization_id, location_id, product_id, quantity_change, movement_type, reference_id, created_by
      )
      values (v_transfer.organization_id, v_transfer.destination_location_id, v_item.product_id,
              v_item.dispatched_quantity - v_item.received_quantity, 'transfer_in', v_transfer.id,
              coalesce(v_transfer.dispatched_by, v_transfer.created_by));
      update public.stock_transfer_items
      set received_quantity = dispatched_quantity where id = v_item.id;
    end loop;
    update public.stock_transfers
    set status = 'received', received_at = now(), received_by = coalesce(dispatched_by, created_by)
    where id = v_transfer.id;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Self-service personal information
-- ---------------------------------------------------------------------------
create or replace function public.update_my_profile(
  p_full_name text,
  p_username text,
  p_phone text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_name text;
  v_username text;
  v_normalized text;
  v_phone text;
begin
  v_profile := public.current_profile();
  if v_profile.id is null then raise exception 'active_profile_required'; end if;
  v_name := trim(coalesce(p_full_name, ''));
  if length(v_name) < 2 or length(v_name) > 120 then raise exception 'valid_full_name_required'; end if;
  v_username := trim(coalesce(p_username, ''));
  v_normalized := lower(regexp_replace(v_username, '[^a-z0-9._-]', '', 'g'));
  if length(v_normalized) < 3 then raise exception 'valid_username_required'; end if;
  v_phone := nullif(regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g'), '');
  if v_phone is not null and length(v_phone) < 9 then raise exception 'invalid_phone_number'; end if;

  begin
    update public.profiles
    set full_name = v_name,
        username = v_username,
        normalized_username = v_normalized,
        phone = v_phone,
        updated_at = now()
    where id = v_profile.id;
  exception when unique_violation then
    raise exception 'username_taken';
  end;

  insert into public.audit_logs (
    organization_id, actor_id, actor_role, branch_id, action, entity_type, entity_id
  ) values (
    v_profile.organization_id, v_profile.id, v_profile.role, v_profile.branch_id,
    'profile_updated', 'profile', v_profile.id
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Manual customer debt (Madeni) such as opening balances
-- ---------------------------------------------------------------------------
alter table public.customer_debts
  alter column sale_id drop not null,
  add column if not exists note text,
  add column if not exists client_transaction_id uuid unique;

create or replace function public.add_customer_debt(
  p_customer_id uuid,
  p_branch_id uuid,
  p_amount numeric,
  p_due_date date default null,
  p_note text default null,
  p_client_transaction_id uuid default gen_random_uuid()
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_debt_id uuid;
  v_journal_id uuid;
begin
  v_profile := public.current_profile();
  if v_profile.id is null or v_profile.role <> 'owner' then raise exception 'owner_required'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'invalid_debt_amount'; end if;
  if not exists (
    select 1 from public.branches b
    where b.id = p_branch_id and b.organization_id = v_profile.organization_id and b.is_active
  ) then raise exception 'authorized_branch_required'; end if;

  select id into v_debt_id from public.customer_debts where client_transaction_id = p_client_transaction_id;
  if v_debt_id is not null then return v_debt_id; end if;

  perform 1 from public.customers c
  where c.id = p_customer_id and c.organization_id = v_profile.organization_id and c.is_active
  for update;
  if not found then raise exception 'customer_not_found'; end if;

  insert into public.customer_debts (
    organization_id, customer_id, branch_id, sale_id, original_amount, outstanding_amount,
    due_date, note, client_transaction_id
  ) values (
    v_profile.organization_id, p_customer_id, p_branch_id, null, round(p_amount, 2), round(p_amount, 2),
    p_due_date, nullif(trim(coalesce(p_note, '')), ''), p_client_transaction_id
  ) returning id into v_debt_id;

  insert into public.debt_transactions (
    organization_id, customer_id, branch_id, debt_id, sale_id, transaction_type, amount,
    balance_after, due_date, created_by
  ) values (
    v_profile.organization_id, p_customer_id, p_branch_id, v_debt_id, null, 'debt_added', round(p_amount, 2),
    (select coalesce(sum(cd.outstanding_amount), 0) from public.customer_debts cd where cd.customer_id = p_customer_id),
    p_due_date, v_profile.id
  );

  insert into public.financial_journals (
    organization_id, branch_id, reference_type, reference_id, description, created_by
  ) values (
    v_profile.organization_id, p_branch_id, 'customer_debt', v_debt_id, 'Customer debt added by Owner', v_profile.id
  ) returning id into v_journal_id;
  insert into public.financial_journal_entries (journal_id, account_code, debit, credit)
  values
    (v_journal_id, 'accounts_receivable', round(p_amount, 2), 0),
    (v_journal_id, 'opening_balances', 0, round(p_amount, 2));

  insert into public.audit_logs (
    organization_id, actor_id, actor_role, branch_id, action, entity_type, entity_id, details
  ) values (
    v_profile.organization_id, v_profile.id, 'owner', p_branch_id,
    'customer_debt_added', 'customer_debt', v_debt_id,
    jsonb_build_object('customer_id', p_customer_id, 'amount', round(p_amount, 2))
  );
  return v_debt_id;
end;
$$;

revoke execute on function public.update_my_profile(text, text, text) from public, anon;
revoke execute on function public.add_customer_debt(uuid, uuid, numeric, date, text, uuid) from public, anon;
revoke execute on function public.sync_profile_email() from public, anon, authenticated;
grant execute on function public.update_my_profile(text, text, text) to authenticated;
grant execute on function public.add_customer_debt(uuid, uuid, numeric, date, text, uuid) to authenticated;
