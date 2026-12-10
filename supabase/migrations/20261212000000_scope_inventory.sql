-- The inventory RPC bypasses RLS, so branch access must be enforced here.
create or replace function public.get_cross_branch_stock(p_search text default '')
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
    and (v_profile.role = 'owner' or il.branch_id = v_profile.branch_id)
    and (p_search = '' or p.name ilike '%' || p_search || '%' or p.sku ilike '%' || p_search || '%')
  order by p.name, il.location_type, il.name;
end;
$$;

create or replace function public.update_product_price(
  p_product_id uuid, p_retail_price numeric, p_wholesale_price numeric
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
  if v_profile.id is null then raise exception 'active_profile_required'; end if;
  if p_retail_price is null or p_wholesale_price is null or p_retail_price <= 0 or p_wholesale_price <= 0 then
    raise exception 'invalid_product_amount_or_quantity';
  end if;
  select pu.id into v_unit_id from public.product_units pu
  join public.products p on p.id = pu.product_id
  where pu.product_id = p_product_id and pu.is_base_unit and p.organization_id = v_profile.organization_id;
  if v_unit_id is null then raise exception 'product_not_found'; end if;
  select jsonb_build_object(
    'retail', max(amount) filter (where price_type = 'retail'),
    'wholesale', max(amount) filter (where price_type = 'wholesale')
  ) into v_old
  from public.branch_prices where product_id = p_product_id and unit_id = v_unit_id and effective_to is null;
  update public.branch_prices set effective_to = now()
  where product_id = p_product_id and unit_id = v_unit_id and effective_to is null;
  insert into public.branch_prices (organization_id, branch_id, product_id, unit_id, price_type, amount, created_by)
  select v_profile.organization_id, b.id, p_product_id, v_unit_id, prices.price_type, prices.amount, v_profile.id
  from public.branches b
  cross join (values ('retail'::text, p_retail_price), ('wholesale'::text, p_wholesale_price)) prices(price_type, amount)
  where b.organization_id = v_profile.organization_id and b.is_active;
  insert into public.audit_logs (organization_id, actor_id, actor_role, action, entity_type, entity_id, details)
  values (v_profile.organization_id, v_profile.id, v_profile.role, 'product_price_changed', 'product', p_product_id,
    jsonb_build_object('old', v_old, 'new', jsonb_build_object('retail', p_retail_price, 'wholesale', p_wholesale_price)));
end;
$$;

create or replace function public.delete_product(p_product_id uuid)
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
  if v_profile.id is null then raise exception 'active_profile_required'; end if;
  if not exists (select 1 from public.products where id = p_product_id and organization_id = v_profile.organization_id) then
    raise exception 'product_not_found';
  end if;
  if exists (select 1 from public.sale_items where product_id = p_product_id)
     or exists (select 1 from public.supplier_purchases where product_id = p_product_id)
     or exists (select 1 from public.stock_transfer_items where product_id = p_product_id)
     or exists (select 1 from public.stock_movements where product_id = p_product_id)
     or exists (select 1 from public.stock_balances where product_id = p_product_id and quantity <> 0) then
    update public.products set is_active = false, updated_at = now() where id = p_product_id;
    v_result := 'archived';
  else
    delete from public.stock_thresholds where product_id = p_product_id;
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

create function public.record_scoped_debt_repayment(
  p_customer_id uuid, p_branch_id uuid, p_amount numeric, p_method public.settlement_method,
  p_client_transaction_id uuid, p_debt_branch_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_branch_id uuid;
  v_debt_branch_id uuid;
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
  if p_amount is null or p_amount <= 0 then raise exception 'repayment_amount_must_be_positive'; end if;
  v_branch_id := case when v_profile.role = 'owner' then p_branch_id else v_profile.branch_id end;
  v_debt_branch_id := case when v_profile.role = 'owner' then p_debt_branch_id else v_profile.branch_id end;
  if v_branch_id is null or not exists (
    select 1 from public.branches b where b.id = v_branch_id and b.organization_id = v_profile.organization_id and b.is_active
  ) then raise exception 'receiving_branch_required'; end if;
  if v_debt_branch_id is not null and not exists (
    select 1 from public.branches b where b.id = v_debt_branch_id and b.organization_id = v_profile.organization_id
  ) then raise exception 'authorized_branch_required'; end if;
  select * into v_existing from public.debt_repayments r where r.client_transaction_id = p_client_transaction_id;
  if found then
    if v_existing.customer_id <> p_customer_id or v_existing.recorded_by <> v_profile.id then
      raise exception 'transaction_id_already_used';
    end if;
    return v_existing.id;
  end if;
  perform 1 from public.customers c where c.id = p_customer_id and c.organization_id = v_profile.organization_id for update;
  if not found then raise exception 'customer_not_found'; end if;
  if (select coalesce(sum(cd.outstanding_amount), 0) from public.customer_debts cd
      where cd.customer_id = p_customer_id and (v_debt_branch_id is null or cd.branch_id = v_debt_branch_id)) < p_amount then
    raise exception 'repayment_exceeds_outstanding_debt';
  end if;
  insert into public.debt_repayments (
    organization_id, client_transaction_id, customer_id, receiving_branch_id, method, amount, recorded_by
  ) values (v_profile.organization_id, p_client_transaction_id, p_customer_id, v_branch_id, p_method, p_amount, v_profile.id)
  returning id into v_repayment_id;
  v_remaining := p_amount;
  for v_debt in
    select cd.id, cd.outstanding_amount, cd.sale_id from public.customer_debts cd
    where cd.customer_id = p_customer_id and cd.outstanding_amount > 0
      and (v_debt_branch_id is null or cd.branch_id = v_debt_branch_id)
    order by cd.created_at, cd.id for update
  loop
    exit when v_remaining = 0;
    v_allocation := least(v_debt.outstanding_amount, v_remaining);
    update public.customer_debts set outstanding_amount = outstanding_amount - v_allocation where id = v_debt.id;
    insert into public.debt_repayment_allocations (repayment_id, debt_id, amount)
    values (v_repayment_id, v_debt.id, v_allocation);
    insert into public.debt_transactions (
      organization_id, customer_id, branch_id, debt_id, sale_id, transaction_type, amount, balance_after, created_by
    ) values (
      v_profile.organization_id, p_customer_id, v_branch_id, v_debt.id, v_debt.sale_id, 'repayment_received', v_allocation,
      (select coalesce(sum(cd.outstanding_amount), 0) from public.customer_debts cd where cd.customer_id = p_customer_id),
      v_profile.id
    );
    v_remaining := v_remaining - v_allocation;
  end loop;
  insert into public.financial_journals (organization_id, branch_id, reference_type, reference_id, description, created_by)
  values (v_profile.organization_id, v_branch_id, 'debt_repayment', v_repayment_id, 'Customer debt repayment', v_profile.id)
  returning id into v_journal_id;
  v_account := case when p_method = 'cash' then 'cash' when p_method = 'bank_transfer' then 'bank' else 'mobile_money' end;
  insert into public.financial_journal_entries (journal_id, account_code, debit, credit)
  values (v_journal_id, v_account, p_amount, 0), (v_journal_id, 'accounts_receivable', 0, p_amount);
  insert into public.audit_logs (organization_id, actor_id, actor_role, branch_id, action, entity_type, entity_id, details)
  values (v_profile.organization_id, v_profile.id, v_profile.role, v_branch_id, 'debt_repayment_recorded',
    'debt_repayment', v_repayment_id, jsonb_build_object('customer_id', p_customer_id, 'amount', p_amount, 'method', p_method));
  return v_repayment_id;
end;
$$;

create or replace function public.record_debt_repayment(
  p_customer_id uuid, p_branch_id uuid, p_amount numeric, p_method public.settlement_method, p_client_transaction_id uuid
)
returns uuid
language sql
security definer
set search_path = public, pg_temp
as $$
  select public.record_scoped_debt_repayment(p_customer_id, p_branch_id, p_amount, p_method, p_client_transaction_id, null);
$$;

revoke execute on function public.record_scoped_debt_repayment(uuid, uuid, numeric, public.settlement_method, uuid, uuid) from public, anon;
grant execute on function public.record_scoped_debt_repayment(uuid, uuid, numeric, public.settlement_method, uuid, uuid) to authenticated;

drop policy if exists "members read debt ledger" on public.debt_transactions;
create policy "members read debt ledger" on public.debt_transactions for select to authenticated
using (
  organization_id = public.my_organization_id()
  and (public.is_owner() or branch_id = (public.current_profile()).branch_id)
);

create function public.update_customer_details(p_customer_id uuid, p_full_name text, p_phone text, p_email text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_phone text;
begin
  v_profile := public.current_profile();
  if v_profile.id is null then raise exception 'active_profile_required'; end if;
  if length(trim(coalesce(p_full_name, ''))) not between 2 and 160 then raise exception 'invalid_customer_name'; end if;
  v_phone := nullif(regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g'), '');
  if v_phone is not null and length(v_phone) < 9 then raise exception 'invalid_phone_number'; end if;
  update public.customers c set full_name = trim(p_full_name), phone_normalized = v_phone, email = nullif(trim(p_email), '')
  where c.id = p_customer_id and c.organization_id = v_profile.organization_id and c.is_active
    and (v_profile.role = 'owner' or exists (
      select 1 from public.customer_debts cd
      where cd.customer_id = c.id and cd.branch_id = v_profile.branch_id and cd.outstanding_amount > 0
    ));
  if not found then raise exception 'customer_not_found'; end if;
  insert into public.audit_logs (organization_id, actor_id, actor_role, branch_id, action, entity_type, entity_id)
  values (v_profile.organization_id, v_profile.id, v_profile.role, v_profile.branch_id, 'customer_updated', 'customer', p_customer_id);
end;
$$;
revoke execute on function public.update_customer_details(uuid, text, text, text) from public, anon;
grant execute on function public.update_customer_details(uuid, text, text, text) to authenticated;
