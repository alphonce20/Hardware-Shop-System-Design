-- Financial controls, daily expenses, cash reconciliation, startup costs,
-- refunds and historical reporting support.

alter table public.organizations
  add column if not exists establishment_date date,
  add column if not exists require_expense_approval boolean not null default false;

create table if not exists public.expense_categories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  name text not null,
  is_active boolean not null default true,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (organization_id, name)
);

create table if not exists public.daily_expenses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  category_id uuid not null references public.expense_categories(id),
  reference_number text not null,
  expense_date date not null,
  description text not null,
  amount numeric(14,2) not null check (amount > 0),
  payment_method text not null check (payment_method in (
    'cash','mpesa','mixx_by_yas','tigo_pesa','airtel_money','halopesa','bank_transfer','other'
  )),
  paid_to text,
  receipt_url text,
  notes text,
  approval_status text not null default 'approved'
    check (approval_status in ('pending','approved','rejected','cancelled')),
  approved_by uuid references public.profiles(id),
  approved_at timestamptz,
  rejection_reason text,
  recorded_by uuid not null references public.profiles(id),
  client_transaction_id uuid not null,
  cancelled_at timestamptz,
  cancellation_reason text,
  created_at timestamptz not null default now(),
  unique (organization_id, reference_number),
  unique (client_transaction_id)
);

create table if not exists public.expense_reversals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  expense_id uuid not null references public.daily_expenses(id),
  reversed_by uuid not null references public.profiles(id),
  reason text not null,
  reversed_at timestamptz not null default now()
);

create table if not exists public.branch_cash_movements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  movement_type text not null,
  reference_id uuid not null,
  amount numeric(14,2) not null check (amount <> 0),
  payment_method text not null default 'cash',
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);
create unique index if not exists branch_cash_movements_reference
  on public.branch_cash_movements(reference_id, movement_type);

create table if not exists public.cash_reconciliations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  closing_date date not null,
  opening_cash numeric(14,2) not null default 0,
  expected_cash numeric(14,2) not null,
  actual_cash numeric(14,2) not null,
  difference numeric(14,2) not null,
  explanation text,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  responsible_user_id uuid not null references public.profiles(id),
  approved_by uuid references public.profiles(id),
  client_transaction_id uuid not null,
  created_at timestamptz not null default now(),
  unique (organization_id, branch_id, closing_date),
  unique (client_transaction_id)
);

create table if not exists public.capital_contributions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid references public.branches(id),
  owner_profile_id uuid not null references public.profiles(id),
  amount numeric(14,2) not null check (amount > 0),
  contribution_date date not null,
  description text,
  receipt_url text,
  client_transaction_id uuid not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.startup_expenses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  category text not null,
  description text not null,
  amount numeric(14,2) not null check (amount > 0),
  expense_date date not null,
  payment_method text not null,
  receipt_url text,
  recorded_by uuid not null references public.profiles(id),
  client_transaction_id uuid not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.refunds (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  original_sale_id uuid not null references public.sales(id),
  reference_number text not null,
  amount numeric(14,2) not null check (amount > 0),
  method text not null,
  reason text not null,
  inventory_restored boolean not null default false,
  status text not null default 'completed' check (status in ('completed','cancelled')),
  recorded_by uuid not null references public.profiles(id),
  client_transaction_id uuid not null unique,
  created_at timestamptz not null default now(),
  unique (organization_id, reference_number)
);

create table if not exists public.refund_items (
  id uuid primary key default gen_random_uuid(),
  refund_id uuid not null references public.refunds(id) on delete cascade,
  sale_item_id uuid not null references public.sale_items(id),
  quantity numeric(14,3) not null check (quantity > 0),
  amount numeric(14,2) not null check (amount > 0)
);

insert into public.expense_categories (organization_id, name, created_by)
select o.id, category.name, p.id
from public.organizations o
join public.profiles p on p.organization_id = o.id and p.role = 'owner' and p.is_active
cross join (
  values
    ('Electricity'), ('Water'), ('Transport'), ('Fuel'), ('Staff payments'),
    ('Rent'), ('Security'), ('Cleaning'), ('Office supplies'),
    ('Repairs and maintenance'), ('Internet and communication'),
    ('Food and refreshments'), ('Government charges'), ('Other operating expenses')
) as category(name)
where not exists (
  select 1 from public.expense_categories ec
  where ec.organization_id = o.id and lower(ec.name) = lower(category.name)
);

create index if not exists daily_expenses_org_branch_date
  on public.daily_expenses(organization_id, branch_id, expense_date desc);
create index if not exists daily_expenses_category
  on public.daily_expenses(category_id);
create index if not exists daily_expenses_method
  on public.daily_expenses(payment_method);
create index if not exists daily_expenses_status
  on public.daily_expenses(approval_status);
create index if not exists branch_cash_movements_org_branch_date
  on public.branch_cash_movements(organization_id, branch_id, created_at desc);
create index if not exists cash_reconciliations_org_branch_date
  on public.cash_reconciliations(organization_id, branch_id, closing_date desc);

alter table public.expense_categories enable row level security;
alter table public.daily_expenses enable row level security;
alter table public.expense_reversals enable row level security;
alter table public.branch_cash_movements enable row level security;
alter table public.cash_reconciliations enable row level security;
alter table public.capital_contributions enable row level security;
alter table public.startup_expenses enable row level security;
alter table public.refunds enable row level security;
alter table public.refund_items enable row level security;

drop policy if exists "members read expense categories" on public.expense_categories;
create policy "members read expense categories"
  on public.expense_categories for select to authenticated
  using (organization_id = public.my_organization_id());

drop policy if exists "owners manage expense categories" on public.expense_categories;
create policy "owners manage expense categories"
  on public.expense_categories for all to authenticated
  using (organization_id = public.my_organization_id() and public.is_owner())
  with check (organization_id = public.my_organization_id() and public.is_owner());

drop policy if exists "authorized expenses" on public.daily_expenses;
create policy "authorized expenses"
  on public.daily_expenses for select to authenticated
  using (
    organization_id = public.my_organization_id()
    and (public.is_owner() or branch_id = (public.current_profile()).branch_id)
  );

drop policy if exists "authorized reversals" on public.expense_reversals;
create policy "authorized reversals"
  on public.expense_reversals for select to authenticated
  using (
    organization_id = public.my_organization_id()
    and (public.is_owner() or exists (
      select 1 from public.daily_expenses e
      where e.id = expense_reversals.expense_id
        and e.branch_id = (public.current_profile()).branch_id
    ))
  );

drop policy if exists "authorized cash movements" on public.branch_cash_movements;
create policy "authorized cash movements"
  on public.branch_cash_movements for select to authenticated
  using (
    organization_id = public.my_organization_id()
    and (public.is_owner() or branch_id = (public.current_profile()).branch_id)
  );

drop policy if exists "authorized reconciliations" on public.cash_reconciliations;
create policy "authorized reconciliations"
  on public.cash_reconciliations for select to authenticated
  using (
    organization_id = public.my_organization_id()
    and (public.is_owner() or branch_id = (public.current_profile()).branch_id)
  );

drop policy if exists "owners read startup and capital" on public.capital_contributions;
create policy "owners read startup and capital"
  on public.capital_contributions for select to authenticated
  using (organization_id = public.my_organization_id() and public.is_owner());

drop policy if exists "owners read startup expenses" on public.startup_expenses;
create policy "owners read startup expenses"
  on public.startup_expenses for select to authenticated
  using (organization_id = public.my_organization_id() and public.is_owner());

drop policy if exists "authorized refunds" on public.refunds;
create policy "authorized refunds"
  on public.refunds for select to authenticated
  using (
    organization_id = public.my_organization_id()
    and (public.is_owner() or branch_id = (public.current_profile()).branch_id)
  );

drop policy if exists "authorized refund items" on public.refund_items;
create policy "authorized refund items"
  on public.refund_items for select to authenticated
  using (exists (
    select 1 from public.refunds r
    where r.id = refund_items.refund_id
      and r.organization_id = public.my_organization_id()
      and (public.is_owner() or r.branch_id = (public.current_profile()).branch_id)
  ));

revoke insert, update, delete on
  public.daily_expenses, public.expense_reversals, public.branch_cash_movements,
  public.cash_reconciliations, public.capital_contributions, public.startup_expenses,
  public.refunds, public.refund_items
  from anon, authenticated;

-- Direct operators and owners cannot write Madeni records outside the ledger
-- functions. Tighten existing debt policies by branch.
drop policy if exists "customers debts visible to organization" on public.customer_debts;
create policy "authorized customer debts"
  on public.customer_debts for select to authenticated
  using (
    organization_id = public.my_organization_id()
    and (public.is_owner() or branch_id = (public.current_profile()).branch_id)
  );

drop policy if exists "members read debt repayments" on public.debt_repayments;
create policy "authorized debt repayments"
  on public.debt_repayments for select to authenticated
  using (
    organization_id = public.my_organization_id()
    and (public.is_owner() or receiving_branch_id = (public.current_profile()).branch_id)
  );

create or replace function public.record_daily_expense(
  p_branch_id uuid,
  p_category_id uuid,
  p_expense_date date,
  p_description text,
  p_amount numeric,
  p_payment_method text,
  p_paid_to text default null,
  p_receipt_url text default null,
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
  v_branch_id uuid;
  v_status text;
  v_expense_id uuid;
  v_reference text;
begin
  v_profile := public.current_profile();
  if v_profile.id is null then raise exception 'active_profile_required'; end if;
  v_branch_id := case when v_profile.role = 'owner' then p_branch_id else v_profile.branch_id end;
  if v_branch_id is null or not exists (
    select 1 from public.branches b
    where b.id = v_branch_id and b.organization_id = v_profile.organization_id
  ) then raise exception 'authorized_branch_required'; end if;
  if p_expense_date is null or p_expense_date > (now() at time zone 'Africa/Dar_es_Salaam')::date
  then raise exception 'invalid_expense_date'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'invalid_expense_amount'; end if;
  if length(trim(coalesce(p_description,''))) < 2 then raise exception 'expense_description_required'; end if;
  if not exists (
    select 1 from public.expense_categories c
    where c.id = p_category_id and c.organization_id = v_profile.organization_id and c.is_active
  ) then raise exception 'expense_category_required'; end if;

  select id into v_expense_id
  from public.daily_expenses
  where client_transaction_id = p_client_transaction_id
  for update;
  if v_expense_id is not null then return v_expense_id; end if;

  if v_profile.role = 'owner' then
    v_status := 'approved';
  elsif exists (
    select 1 from public.organizations o
    where o.id = v_profile.organization_id and o.require_expense_approval
  ) then
    v_status := 'pending';
  else
    v_status := 'approved';
  end;

  v_reference := 'EXP-' || to_char(p_expense_date, 'YYYYMMDD') || '-' ||
    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  insert into public.daily_expenses (
    organization_id, branch_id, category_id, reference_number, expense_date,
    description, amount, payment_method, paid_to, receipt_url, notes,
    approval_status, approved_by, approved_at, recorded_by, client_transaction_id
  )
  values (
    v_profile.organization_id, v_branch_id, p_category_id, v_reference, p_expense_date,
    trim(p_description), p_amount, p_payment_method, nullif(trim(coalesce(p_paid_to,'')), ''),
    nullif(trim(coalesce(p_receipt_url,'')), ''), nullif(trim(coalesce(p_notes,'')), ''),
    v_status,
    case when v_status = 'approved' then v_profile.id else null end,
    case when v_status = 'approved' then now() else null end,
    v_profile.id, p_client_transaction_id
  )
  returning id into v_expense_id;

  if v_status = 'approved' and p_payment_method = 'cash' then
    insert into public.branch_cash_movements (
      organization_id, branch_id, movement_type, reference_id,
      amount, payment_method, created_by
    )
    values (
      v_profile.organization_id, v_branch_id, 'cash_expense', v_expense_id,
      -p_amount, 'cash', v_profile.id
    );
  end if;

  insert into public.audit_logs (
    organization_id, actor_id, actor_role, branch_id, action,
    entity_type, entity_id, reason, details
  )
  values (
    v_profile.organization_id, v_profile.id, v_profile.role, v_branch_id,
    'expense_recorded', 'daily_expense', v_expense_id, null,
    jsonb_build_object('amount', p_amount, 'status', v_status, 'payment_method', p_payment_method)
  );
  return v_expense_id;
end;
$$;

create or replace function public.approve_daily_expense(
  p_expense_id uuid,
  p_decision text,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_expense public.daily_expenses;
begin
  v_profile := public.current_profile();
  if v_profile.id is null or v_profile.role <> 'owner' then raise exception 'owner_required'; end if;
  select * into v_expense
  from public.daily_expenses e
  where e.id = p_expense_id and e.organization_id = v_profile.organization_id
  for update;
  if v_expense.id is null then raise exception 'expense_not_found'; end if;
  if v_expense.approval_status in ('approved','rejected','cancelled') then
    raise exception 'expense_status_is_terminal';
  end if;
  if p_decision not in ('approved','rejected') then raise exception 'invalid_approval_decision'; end if;
  if p_decision = 'rejected' and length(trim(coalesce(p_reason,''))) < 3 then
    raise exception 'reason_required';
  end if;

  update public.daily_expenses
  set approval_status = p_decision,
      approved_by = v_profile.id,
      approved_at = now(),
      rejection_reason = case when p_decision = 'rejected' then trim(p_reason) else null end
  where id = v_expense.id;

  if p_decision = 'rejected' then
    delete from public.branch_cash_movements
    where reference_id = v_expense.id and movement_type = 'cash_expense';
  end if;

  if p_decision = 'approved' and v_expense.payment_method = 'cash'
     and not exists (
       select 1 from public.branch_cash_movements m
       where m.reference_id = v_expense.id and m.movement_type = 'cash_expense'
     )
  then
    insert into public.branch_cash_movements (
      organization_id, branch_id, movement_type, reference_id,
      amount, payment_method, created_by
    )
    values (
      v_expense.organization_id, v_expense.branch_id, 'cash_expense',
      v_expense.id, -v_expense.amount, 'cash', v_profile.id
    );
  end if;

  insert into public.audit_logs (
    organization_id, actor_id, actor_role, branch_id, action,
    entity_type, entity_id, reason, details
  )
  values (
    v_profile.organization_id, v_profile.id, v_profile.role, v_expense.branch_id,
    'expense_' || p_decision, 'daily_expense', v_expense.id, p_reason,
    jsonb_build_object('old_status', v_expense.approval_status)
  );
end;
$$;

create or replace function public.reverse_daily_expense(
  p_expense_id uuid,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_expense public.daily_expenses;
begin
  v_profile := public.current_profile();
  if v_profile.id is null or v_profile.role <> 'owner' then raise exception 'owner_required'; end if;
  if length(trim(coalesce(p_reason,''))) < 3 then raise exception 'reason_required'; end if;
  select * into v_expense
  from public.daily_expenses e
  where e.id = p_expense_id and e.organization_id = v_profile.organization_id
  for update;
  if v_expense.id is null then raise exception 'expense_not_found'; end if;
  if v_expense.approval_status = 'cancelled' then return; end if;

  update public.daily_expenses
  set approval_status = 'cancelled',
      cancelled_at = now(),
      cancellation_reason = trim(p_reason)
  where id = v_expense.id;

  insert into public.expense_reversals (
    organization_id, expense_id, reversed_by, reason
  )
  values (v_profile.organization_id, v_expense.id, v_profile.id, trim(p_reason));

  delete from public.branch_cash_movements
  where reference_id = v_expense.id and movement_type = 'cash_expense';

  insert into public.audit_logs (
    organization_id, actor_id, actor_role, branch_id, action,
    entity_type, entity_id, reason, details
  )
  values (
    v_profile.organization_id, v_profile.id, v_profile.role, v_expense.branch_id,
    'expense_reversed', 'daily_expense', v_expense.id, trim(p_reason),
    jsonb_build_object('amount', v_expense.amount)
  );
end;
$$;

create or replace function public.save_cash_reconciliation(
  p_branch_id uuid,
  p_closing_date date,
  p_opening_cash numeric,
  p_actual_cash numeric,
  p_explanation text,
  p_client_transaction_id uuid default gen_random_uuid()
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_branch_id uuid;
  v_expected numeric(14,2);
  v_reconciliation_id uuid;
begin
  v_profile := public.current_profile();
  if v_profile.id is null then raise exception 'active_profile_required'; end if;
  v_branch_id := case when v_profile.role = 'owner' then p_branch_id else v_profile.branch_id end;
  if v_branch_id is null or not exists (
    select 1 from public.branches b
    where b.id = v_branch_id and b.organization_id = v_profile.organization_id
  ) then raise exception 'authorized_branch_required'; end if;

  select id into v_reconciliation_id
  from public.cash_reconciliations
  where client_transaction_id = p_client_transaction_id
  for update;
  if v_reconciliation_id is not null then return v_reconciliation_id; end if;

  select coalesce(p_opening_cash,0) +
         coalesce(sum(m.amount) filter (where m.movement_type <> 'opening_cash'),0)
  into v_expected
  from public.branch_cash_movements m
  where m.organization_id = v_profile.organization_id
    and m.branch_id = v_branch_id
    and (m.created_at at time zone 'Africa/Dar_es_Salaam')::date <= p_closing_date;

  insert into public.cash_reconciliations (
    organization_id, branch_id, closing_date, opening_cash, expected_cash,
    actual_cash, difference, explanation, responsible_user_id, client_transaction_id
  )
  values (
    v_profile.organization_id, v_branch_id, p_closing_date, coalesce(p_opening_cash,0),
    v_expected, p_actual_cash, p_actual_cash - v_expected,
    nullif(trim(coalesce(p_explanation,'')), ''), v_profile.id, p_client_transaction_id
  )
  returning id into v_reconciliation_id;

  insert into public.audit_logs (
    organization_id, actor_id, actor_role, branch_id, action,
    entity_type, entity_id, reason, details
  )
  values (
    v_profile.organization_id, v_profile.id, v_profile.role, v_branch_id,
    'cash_reconciliation_saved', 'cash_reconciliation', v_reconciliation_id,
    p_explanation,
    jsonb_build_object('expected', v_expected, 'actual', p_actual_cash,
      'difference', p_actual_cash - v_expected)
  );
  return v_reconciliation_id;
end;
$$;

create or replace function public.record_startup_cost(
  p_category text,
  p_description text,
  p_amount numeric,
  p_expense_date date,
  p_payment_method text,
  p_receipt_url text default null,
  p_client_transaction_id uuid default gen_random_uuid()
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
  if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount'; end if;
  select id into v_id from public.startup_expenses where client_transaction_id = p_client_transaction_id;
  if v_id is not null then return v_id; end if;
  insert into public.startup_expenses (
    organization_id, category, description, amount, expense_date,
    payment_method, receipt_url, recorded_by, client_transaction_id
  )
  values (
    v_profile.organization_id, trim(p_category), trim(p_description), p_amount,
    p_expense_date, p_payment_method, nullif(trim(coalesce(p_receipt_url,'')), ''),
    v_profile.id, p_client_transaction_id
  )
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.record_capital_contribution(
  p_branch_id uuid,
  p_amount numeric,
  p_contribution_date date,
  p_description text default null,
  p_receipt_url text default null,
  p_client_transaction_id uuid default gen_random_uuid()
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
  if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount'; end if;
  select id into v_id from public.capital_contributions where client_transaction_id = p_client_transaction_id;
  if v_id is not null then return v_id; end;
  insert into public.capital_contributions (
    organization_id, branch_id, owner_profile_id, amount, contribution_date,
    description, receipt_url, client_transaction_id
  )
  values (
    v_profile.organization_id, p_branch_id, v_profile.id, p_amount, p_contribution_date,
    nullif(trim(coalesce(p_description,'')), ''), nullif(trim(coalesce(p_receipt_url,'')), ''),
    p_client_transaction_id
  )
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.set_establishment_date(p_establishment_date date)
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
  update public.organizations
  set establishment_date = p_establishment_date, updated_at = now()
  where id = v_profile.organization_id;
end;
$$;

create or replace function public.get_dashboard_summary(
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
  v_sales numeric(14,2);
  v_count integer;
  v_cash numeric(14,2);
  v_mobile numeric(14,2);
  v_bank numeric(14,2);
  v_debt numeric(14,2);
  v_repayments numeric(14,2);
  v_outstanding numeric(14,2);
  v_cogs numeric(14,2);
  v_expenses numeric(14,2);
  v_cash_expenses numeric(14,2);
  v_credit_sales numeric(14,2);
begin
  v_profile := public.current_profile();
  if v_profile.id is null then raise exception 'active_profile_required'; end if;
  v_branch_id := case when v_profile.role = 'owner' then p_branch_id else v_profile.branch_id end;
  if v_branch_id is not null and not exists (
    select 1 from public.branches b
    where b.id = v_branch_id and b.organization_id = v_profile.organization_id
  ) then raise exception 'authorized_branch_required'; end if;
  v_start := p_day::timestamp at time zone 'Africa/Dar_es_Salaam';
  v_end := (p_day + 1)::timestamp at time zone 'Africa/Dar_es_Salaam';

  select coalesce(sum(s.total_amount),0), count(*),
         coalesce(sum(s.credit_amount),0)
  into v_sales, v_count, v_credit_sales
  from public.sales s
  where s.organization_id = v_profile.organization_id and s.status = 'completed'
    and s.created_at >= v_start and s.created_at < v_end
    and (v_branch_id is null or s.branch_id = v_branch_id);

  select
    coalesce(sum(ss.amount) filter (where ss.method = 'cash'),0),
    coalesce(sum(ss.amount) filter (where ss.method in ('mpesa','mixx_by_yas','tigo_pesa','airtel_money','halopesa')),0),
    coalesce(sum(ss.amount) filter (where ss.method = 'bank_transfer'),0)
  into v_cash, v_mobile, v_bank
  from public.sale_settlements ss
  join public.sales s on s.id = ss.sale_id
  where s.organization_id = v_profile.organization_id and s.status = 'completed'
    and s.created_at >= v_start and s.created_at < v_end
    and (v_branch_id is null or s.branch_id = v_branch_id);

  select coalesce(sum(cd.original_amount),0) into v_debt
  from public.customer_debts cd
  where cd.organization_id = v_profile.organization_id
    and cd.created_at >= v_start and cd.created_at < v_end
    and (v_branch_id is null or cd.branch_id = v_branch_id);

  select coalesce(sum(r.amount),0) into v_repayments
  from public.debt_repayments r
  where r.organization_id = v_profile.organization_id
    and r.created_at >= v_start and r.created_at < v_end
    and (v_branch_id is null or r.receiving_branch_id = v_branch_id);

  select coalesce(sum(e.amount),0) into v_expenses
  from public.daily_expenses e
  where e.organization_id = v_profile.organization_id
    and e.expense_date = p_day
    and e.approval_status = 'approved'
    and (v_branch_id is null or e.branch_id = v_branch_id);

  select coalesce(sum(e.amount),0) into v_cash_expenses
  from public.daily_expenses e
  where e.organization_id = v_profile.organization_id
    and e.expense_date = p_day
    and e.approval_status = 'approved'
    and e.payment_method = 'cash'
    and (v_branch_id is null or e.branch_id = v_branch_id);

  select coalesce(sum(cd.outstanding_amount),0) into v_outstanding
  from public.customer_debts cd
  where cd.organization_id = v_profile.organization_id
    and cd.outstanding_amount > 0
    and (v_branch_id is null or cd.branch_id = v_branch_id);

  if v_profile.role = 'owner' then
    select coalesce(sum(sic.total_cost),0) into v_cogs
    from public.sale_item_costs sic
    join public.sale_items si on si.id = sic.sale_item_id
    join public.sales s on s.id = si.sale_id
    where s.organization_id = v_profile.organization_id and s.status = 'completed'
      and s.created_at >= v_start and s.created_at < v_end
      and (v_branch_id is null or s.branch_id = v_branch_id);
  else
    v_cogs := null;
  end if;

  return jsonb_build_object(
    'role', v_profile.role,
    'sales_today', v_sales::text,
    'transactions_today', v_count,
    'cash_collected_today', v_cash::text,
    'mobile_collected_today', v_mobile::text,
    'bank_collected_today', v_bank::text,
    'new_debt_today', v_debt::text,
    'debt_repayments_today', v_repayments::text,
    'credit_sales_today', v_credit_sales::text,
    'outstanding_debt', v_outstanding::text,
    'gross_profit_today', case when v_cogs is null then null else (v_sales - v_cogs)::text end,
    'operating_expenses_today', v_expenses::text,
    'cash_expenses_today', v_cash_expenses::text
  );
end;
$$;

revoke execute on function public.record_daily_expense(uuid,uuid,date,text,numeric,text,text,text,text,uuid) from public, anon;
grant execute on function public.record_daily_expense(uuid,uuid,date,text,numeric,text,text,text,text,uuid) to authenticated;
revoke execute on function public.approve_daily_expense(uuid,text,text) from public, anon;
grant execute on function public.approve_daily_expense(uuid,text,text) to authenticated;
revoke execute on function public.reverse_daily_expense(uuid,text) from public, anon;
grant execute on function public.reverse_daily_expense(uuid,text) to authenticated;
revoke execute on function public.save_cash_reconciliation(uuid,date,numeric,numeric,text,uuid) from public, anon;
grant execute on function public.save_cash_reconciliation(uuid,date,numeric,numeric,text,uuid) to authenticated;
revoke execute on function public.record_startup_cost(text,text,numeric,date,text,text,uuid) from public, anon;
grant execute on function public.record_startup_cost(text,text,numeric,date,text,text,uuid) to authenticated;
revoke execute on function public.record_capital_contribution(uuid,numeric,date,text,text,uuid) from public, anon;
grant execute on function public.record_capital_contribution(uuid,numeric,date,text,text,uuid) to authenticated;
revoke execute on function public.set_establishment_date(date) from public, anon;
grant execute on function public.set_establishment_date(date) to authenticated;
grant execute on function public.get_dashboard_summary(date, uuid) to authenticated;

create or replace function public.record_sale_cash_movement()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_sale public.sales;
begin
  select * into v_sale from public.sales s where s.id = new.sale_id;
  if v_sale.id is null or v_sale.status <> 'completed' then return new; end if;
  if new.method = 'cash' then
    insert into public.branch_cash_movements (
      organization_id, branch_id, movement_type, reference_id,
      amount, payment_method, created_by
    )
    values (
      v_sale.organization_id, v_sale.branch_id, 'sale_collection',
      v_sale.id, new.amount, 'cash', new.recorded_by
    )
    on conflict (reference_id, movement_type) do update
    set amount = public.branch_cash_movements.amount + excluded.amount,
        created_at = public.branch_cash_movements.created_at;
  end if;
  return new;
end;
$$;

drop trigger if exists sale_settlement_cash_movement on public.sale_settlements;
create trigger sale_settlement_cash_movement
  after insert on public.sale_settlements
  for each row execute function public.record_sale_cash_movement();

create or replace function public.record_repayment_cash_movement()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.method = 'cash' then
    insert into public.branch_cash_movements (
      organization_id, branch_id, movement_type, reference_id,
      amount, payment_method, created_by
    )
    values (
      new.organization_id, new.receiving_branch_id, 'debt_repayment',
      new.id, new.amount, 'cash', new.recorded_by
    )
    on conflict (reference_id, movement_type) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists repayment_cash_movement on public.debt_repayments;
create trigger repayment_cash_movement
  after insert on public.debt_repayments
  for each row execute function public.record_repayment_cash_movement();
