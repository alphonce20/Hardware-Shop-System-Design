import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, SettlementMethod } from "../database.types";
import {
  DEMO_PASSWORD,
  type DemoSale,
  type DemoState,
  branchPrefix,
  centsToString,
  createSeedState,
  lineCents,
} from "./demo-seed";

export type DemoClient = SupabaseClient<Database>;

const STATE_KEY = "hardware-demo-state-v2";
const SESSION_KEY = "hardware-demo-session-v1";
const MOBILE_METHODS: SettlementMethod[] = ["mpesa", "mixx_by_yas", "airtel_money", "halopesa"];

interface Storage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  };
}

type Row = Record<string, unknown>;
type Failure = { message: string };
type Result<T> = { data: T; error: null } | { data: null; error: Failure };

const ok = <T,>(data: T): Result<T> => ({ data, error: null });
const fail = (message: string): Result<never> => ({ data: null, error: { message } });
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const toCents = (value: string | number): number => Math.round(Number(value) * 100);

class DemoQuery implements PromiseLike<Result<Row[]>> {
  constructor(private rows: Row[]) {}

  select(_columns?: string) {
    return this;
  }

  eq(column: string, value: unknown) {
    this.rows = this.rows.filter((row) => row[column] === value);
    return this;
  }

  gt(column: string, value: number) {
    this.rows = this.rows.filter((row) => Number(row[column]) > value);
    return this;
  }

  order(column: string, options?: { ascending?: boolean }) {
    const direction = options?.ascending === false ? -1 : 1;
    this.rows = [...this.rows].sort((a, b) => String(a[column] ?? "").localeCompare(String(b[column] ?? "")) * direction);
    return this;
  }

  limit(count: number) {
    this.rows = this.rows.slice(0, count);
    return this;
  }

  maybeSingle(): Promise<Result<Row | null>> {
    return Promise.resolve(ok(clone(this.rows[0] ?? null)));
  }

  then<R1 = Result<Row[]>, R2 = never>(
    onfulfilled?: ((value: Result<Row[]>) => R1 | PromiseLike<R1>) | null,
    onrejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null,
  ): PromiseLike<R1 | R2> {
    return Promise.resolve(ok(clone(this.rows))).then(onfulfilled, onrejected);
  }
}

function formatDay(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Dar_es_Salaam" }).format(date);
}

export function createDemoClient(storage: Storage = globalThis.localStorage ?? memoryStorage()): DemoClient {
  function load(): DemoState {
    try {
      const raw = storage.getItem(STATE_KEY);
      if (raw) return JSON.parse(raw) as DemoState;
    } catch {
      // Corrupt demo data is replaced with a fresh seed.
    }
    const seeded = createSeedState();
    storage.setItem(STATE_KEY, JSON.stringify(seeded));
    return seeded;
  }

  const state = load();
  const save = () => storage.setItem(STATE_KEY, JSON.stringify(state));
  const listeners = new Set<(event: string, session: unknown) => void>();

  function currentSession() {
    const userId = storage.getItem(SESSION_KEY);
    const profile = state.profiles.find((item) => item.id === userId);
    return profile ? { access_token: "demo-token", user: { id: profile.id, email: profile.email } } : null;
  }

  const currentProfile = () => state.profiles.find((item) => item.id === currentSession()?.user.id) ?? null;
  const notify = (event: string) => listeners.forEach((listener) => listener(event, currentSession()));
  const locationFor = (branchId: string | null) => state.locations.find((item) => item.branchId === branchId);

  function visibleBranchId(requested: string | null): string | null {
    const profile = currentProfile();
    return profile?.role === "owner" ? requested : (profile?.branch_id ?? null);
  }

  function table(name: string): DemoQuery {
    const profile = currentProfile();
    if (!profile) return new DemoQuery([]);
    if (!profile.is_active && name !== "profiles") return new DemoQuery([]);
    const scoped = (rows: Row[]) => (profile.role === "owner" ? rows : rows.filter((row) => row.branch_id === profile.branch_id));
    switch (name) {
      case "profiles":
        return new DemoQuery(
          state.profiles
            .filter((item) => profile.role === "owner" || item.id === profile.id)
            .map(({ email: _email, password: _password, ...rest }) => rest),
        );
      case "branches":
        return new DemoQuery(state.branches as unknown as Row[]);
      case "products":
        return new DemoQuery(state.products.map((product) => product.record) as unknown as Row[]);
      case "customers":
        return new DemoQuery(state.customers as unknown as Row[]);
      case "customer_debts":
        return new DemoQuery(scoped(state.debts as unknown as Row[]));
      case "sales":
        return new DemoQuery(
          scoped(state.sales as unknown as Row[]).map(({ customer_id: _c, cost_cents: _k, settlements: _s, ...rest }) => rest),
        );
      case "suppliers":
        return new DemoQuery(profile.role === "owner" ? (state.suppliers as unknown as Row[]) : []);
      case "supplier_purchases":
        return new DemoQuery(profile.role === "owner" ? (state.purchases as unknown as Row[]) : []);
      default:
        return new DemoQuery([]);
    }
  }

  function dashboard(day: string, requestedBranch: string | null) {
    const profile = currentProfile()!;
    const branchId = visibleBranchId(requestedBranch);
    const inScope = <T extends { branch_id: string }>(rows: T[]) => (branchId ? rows.filter((row) => row.branch_id === branchId) : rows);
    const todays = inScope(state.sales).filter((sale) => sale.status === "completed" && formatDay(new Date(sale.created_at)) === day);
    const settled = (match: (method: SettlementMethod) => boolean) =>
      todays.flatMap((sale) => sale.settlements).filter((entry) => match(entry.method)).reduce((sum, entry) => sum + entry.cents, 0);
    const salesTotal = todays.reduce((sum, sale) => sum + toCents(sale.total_amount), 0);
    const debts = inScope(state.debts);
    return {
      role: profile.role,
      sales_today: centsToString(salesTotal),
      transactions_today: todays.length,
      cash_collected_today: centsToString(settled((method) => method === "cash")),
      mobile_collected_today: centsToString(settled((method) => MOBILE_METHODS.includes(method))),
      bank_collected_today: centsToString(settled((method) => method === "bank_transfer")),
      new_debt_today: centsToString(todays.reduce((sum, sale) => sum + toCents(sale.credit_amount), 0)),
      debt_repayments_today: "0.00",
      credit_sales_today: centsToString(todays.reduce((sum, sale) => sum + toCents(sale.credit_amount), 0)),
      outstanding_debt: centsToString(debts.reduce((sum, debt) => sum + toCents(debt.outstanding_amount), 0)),
      gross_profit_today: profile.role === "owner" ? centsToString(salesTotal - todays.reduce((sum, sale) => sum + sale.cost_cents, 0)) : null,
      operating_expenses_today: profile.role === "owner" ? "0.00" : null,
      cash_expenses_today: "0.00",
    };
  }

  function createSale(args: Row): Result<unknown> {
    const profile = currentProfile();
    if (!profile) return fail("not_authenticated");
    const branchId = visibleBranchId(args.p_branch_id as string | null);
    const branch = state.branches.find((item) => item.id === branchId);
    const location = locationFor(branchId);
    if (!branch || !location) return fail("Select an active branch.");

    const transactionId = args.p_client_transaction_id as string;
    const existingId = state.transactions[transactionId];
    const existing = state.sales.find((sale) => sale.id === existingId);
    const summary = (sale: DemoSale) => [{
      sale_id: sale.id,
      receipt_number: sale.receipt_number,
      total_amount: sale.total_amount,
      amount_collected: sale.amount_collected,
      credit_amount: sale.credit_amount,
    }];
    if (existing) return ok(summary(existing));

    const items = args.p_items as Array<{ product_id: string; quantity: string }>;
    const requested = new Map<string, number>();
    let total = 0;
    let cost = 0;
    for (const item of items) {
      const product = state.products.find((entry) => entry.record.id === item.product_id);
      if (!product) return fail("product_or_active_price_not_found");
      const quantity = Math.round(Number(item.quantity) * 1000);
      if (!Number.isFinite(quantity) || quantity <= 0) return fail("Enter valid quantities for all items.");
      requested.set(product.record.id, (requested.get(product.record.id) ?? 0) + quantity);
      total += lineCents(quantity, product.retailCents);
      cost += lineCents(quantity, product.costCents);
    }
    for (const [productId, quantity] of requested) {
      if ((state.stock[`${location.id}|${productId}`] ?? 0) < quantity) return fail("insufficient_stock");
    }

    const settlements = (args.p_settlements as Array<{ method: SettlementMethod; amount: string }>).map((entry) => ({
      method: entry.method,
      cents: toCents(entry.amount),
    }));
    const collected = settlements.reduce((sum, entry) => sum + entry.cents, 0);
    const credit = total - collected;
    if (credit < 0) return fail("Enter valid external collection amounts that do not exceed the sale total.");

    const customerId = (args.p_customer_id as string | null) ?? null;
    if (credit > 0 && !state.customers.some((entry) => entry.id === customerId)) return fail("customer_required_for_credit");

    for (const [productId, quantity] of requested) {
      const key = `${location.id}|${productId}`;
      state.stock[key] -= quantity;
      state.stockUpdatedAt[key] = new Date().toISOString();
      state.soldProductIds ??= [];
      if (!state.soldProductIds.includes(productId)) state.soldProductIds.push(productId);
    }
    state.receiptSeq += 1;
    const sale: DemoSale = {
      id: crypto.randomUUID(),
      receipt_number: `${branchPrefix(branch.name)}-${String(state.receiptSeq).padStart(5, "0")}`,
      total_amount: centsToString(total),
      amount_collected: centsToString(collected),
      credit_amount: centsToString(credit),
      created_at: new Date().toISOString(),
      status: "completed",
      branch_id: branch.id,
      customer_id: customerId,
      cost_cents: cost,
      settlements: settlements.filter((entry) => entry.cents > 0),
    };
    state.sales.unshift(sale);
    state.transactions[transactionId] = sale.id;
    if (credit > 0 && customerId) {
      state.debts.push({
        id: crypto.randomUUID(),
        organization_id: "org-demo",
        customer_id: customerId,
        branch_id: branch.id,
        sale_id: sale.id,
        original_amount: centsToString(credit),
        outstanding_amount: centsToString(credit),
        due_date: (args.p_due_date as string | null) ?? null,
        created_at: sale.created_at,
      });
    }
    save();
    return ok(summary(sale));
  }

  function rpc(name: string, args: Row = {}): Promise<Result<unknown>> {
    return Promise.resolve().then((): Result<unknown> => {
      const profile = currentProfile();
      if (name !== "list_signup_branches" && profile && !profile.is_active) return fail("active_profile_required");
      const ownerOnly = () => profile?.role !== "owner";
      switch (name) {
        case "get_dashboard_summary":
          return profile ? ok(dashboard(String(args.p_day), (args.p_branch_id as string | null) ?? null)) : fail("not_authenticated");
        case "get_sellable_products": {
          const location = locationFor(visibleBranchId((args.p_branch_id as string | null) ?? null));
          if (!location) return ok([]);
          const search = String(args.p_search ?? "").toLowerCase();
          return ok(
            state.products
              .filter((product) => product.record.is_active && `${product.record.name} ${product.record.sku}`.toLowerCase().includes(search))
              .map((product) => ({
                product_id: product.record.id,
                name: product.record.name,
                sku: product.record.sku,
                unit_id: product.unitId,
                unit_name: product.unitName,
                conversion_factor: "1",
                retail_price: centsToString(product.retailCents),
                wholesale_price: centsToString(product.wholesaleCents),
                available_quantity: String((state.stock[`${location.id}|${product.record.id}`] ?? 0) / 1000),
              })),
          );
        }
        case "get_cross_branch_stock": {
          if (!profile) return fail("not_authenticated");
          const search = String(args.p_search ?? "").toLowerCase();
          const rows = state.products
            .filter((product) => `${product.record.name} ${product.record.sku}`.toLowerCase().includes(search))
            .flatMap((product) =>
              state.locations.flatMap((location) => {
                if (profile.role !== "owner" && (!profile.branch_id || location.branchId !== profile.branch_id)) return [];
                const key = `${location.id}|${product.record.id}`;
                if (!(key in state.stock)) return [];
                return [{
                  product_id: product.record.id,
                  product_name: product.record.name,
                  sku: product.record.sku,
                  location_name: location.name,
                  location_type: location.type,
                  quantity: String(state.stock[key] / 1000),
                  unit_abbreviation: product.unitAbbreviation,
                  last_updated: state.stockUpdatedAt[key],
                }];
              }),
            );
          return ok(rows);
        }
        case "create_sale":
          return createSale(args);
        case "register_customer": {
          const phone = args.p_phone ? String(args.p_phone).replace(/\s+/g, "") : null;
          if (phone && state.customers.some((customer) => customer.phone_normalized === phone)) return fail("duplicate key value");
          const id = crypto.randomUUID();
          state.customers.push({
            id,
            organization_id: "org-demo",
            full_name: String(args.p_full_name),
            phone_normalized: phone,
            email: (args.p_email as string | null) ?? null,
            address: null,
            customer_type: "retail",
            is_active: true,
            created_by: profile?.id ?? "",
            created_at: new Date().toISOString(),
          });
          save();
          return ok(id);
        }
        case "update_customer_details": {
          if (!profile) return fail("active_profile_required");
          const customer = state.customers.find((entry) => entry.id === args.p_customer_id && entry.is_active);
          if (!customer || (profile.role !== "owner" && !state.debts.some((debt) => debt.customer_id === customer.id && debt.branch_id === profile.branch_id && Number(debt.outstanding_amount) > 0))) return fail("customer_not_found");
          const fullName = String(args.p_full_name ?? "").trim();
          const phone = String(args.p_phone ?? "").replace(/[^0-9+]/g, "") || null;
          if (fullName.length < 2 || fullName.length > 160) return fail("invalid_customer_name");
          if (phone && phone.length < 9) return fail("invalid_phone_number");
          if (phone && state.customers.some((entry) => entry.id !== customer.id && entry.phone_normalized === phone)) return fail("duplicate key value");
          customer.full_name = fullName;
          customer.phone_normalized = phone;
          customer.email = String(args.p_email ?? "").trim() || null;
          save();
          return ok(null);
        }
        case "record_debt_repayment":
        case "record_scoped_debt_repayment": {
          if (!profile) return fail("active_profile_required");
          const debtBranch = profile.role === "owner" ? args.p_debt_branch_id : profile.branch_id;
          let remaining = toCents(args.p_amount as number);
          const open = state.debts
            .filter((debt) => debt.customer_id === args.p_customer_id && (!debtBranch || debt.branch_id === debtBranch) && toCents(debt.outstanding_amount) > 0)
            .sort((a, b) => a.created_at.localeCompare(b.created_at));
          if (remaining > open.reduce((sum, debt) => sum + toCents(debt.outstanding_amount), 0)) return fail("repayment_exceeds_outstanding_debt");
          for (const debt of open) {
            const applied = Math.min(remaining, toCents(debt.outstanding_amount));
            debt.outstanding_amount = centsToString(toCents(debt.outstanding_amount) - applied);
            remaining -= applied;
          }
          save();
          return ok(crypto.randomUUID());
        }
        case "list_signup_branches":
          return ok(state.branches.filter((branch) => branch.is_active).map(({ id, name }) => ({ id, name })));
        case "review_operator_access": {
          if (ownerOnly()) return fail("owner_required");
          const target = state.profiles.find((item) => item.id === args.p_profile_id && item.role === "branch_operator");
          if (!target) return fail("operator_not_found");
          const decision = String(args.p_decision);
          if (decision === "approve" || decision === "reactivate") {
            const branchId = (args.p_branch_id as string | null) ?? target.branch_id;
            if (!state.branches.some((branch) => branch.id === branchId)) return fail("authorized_branch_required");
            const taken = state.profiles.some((item) => item.role === "branch_operator" && item.is_active && item.branch_id === branchId && item.id !== target.id);
            if (taken) return fail("branch_already_has_active_operator");
            target.branch_id = branchId;
            target.is_active = true;
            target.approval_status = "approved";
          } else if (decision === "reject") {
            target.is_active = false;
            target.approval_status = "rejected";
          } else if (decision === "deactivate") {
            target.is_active = false;
          } else {
            return fail("invalid_decision");
          }
          save();
          return ok(null);
        }
        case "set_stock_threshold": {
          const branchId = visibleBranchId((args.p_branch_id as string | null) ?? null);
          if (!branchId || !state.branches.some((branch) => branch.id === branchId)) return fail("authorized_branch_required");
          const minimum = Math.round(Number(args.p_min_quantity) * 1000);
          if (!Number.isFinite(minimum) || minimum < 0) return fail("threshold_must_not_be_negative");
          if (!state.products.some((product) => product.record.id === args.p_product_id)) return fail("product_not_found");
          state.thresholds[`${branchId}|${String(args.p_product_id)}`] = minimum;
          save();
          return ok(null);
        }
        case "get_stock_levels": {
          const scope = visibleBranchId((args.p_branch_id as string | null) ?? null);
          const warehouse = state.locations.find((location) => location.type === "warehouse");
          const rank = { out: 0, low: 1, ok: 2 } as const;
          const rows = state.products
            .filter((product) => product.record.is_active)
            .flatMap((product) =>
              state.branches
                .filter((branch) => branch.is_active && (!scope || branch.id === scope))
                .map((branch) => {
                  const quantity = state.stock[`${locationFor(branch.id)?.id}|${product.record.id}`] ?? 0;
                  const minimum = state.thresholds[`${branch.id}|${product.record.id}`] ?? Math.round(Number(product.record.reorder_level) * 1000);
                  const status: "out" | "low" | "ok" = quantity <= 0 ? "out" : minimum > 0 && quantity <= minimum ? "low" : "ok";
                  return {
                    product_id: product.record.id,
                    product_name: product.record.name,
                    sku: product.record.sku,
                    branch_id: branch.id,
                    branch_name: branch.name,
                    unit_abbreviation: product.unitAbbreviation,
                    available: String(quantity / 1000),
                    minimum: String(minimum / 1000),
                    suggested_reorder: String(Math.max(minimum * 2 - quantity, 0) / 1000),
                    warehouse_available: String((state.stock[`${warehouse?.id}|${product.record.id}`] ?? 0) / 1000),
                    status,
                  };
                }),
            )
            .sort((a, b) => rank[a.status] - rank[b.status] || a.product_name.localeCompare(b.product_name) || a.branch_name.localeCompare(b.branch_name));
          return ok(rows);
        }
        case "create_product": {
          const branchId = visibleBranchId((args.p_branch_id as string | null) ?? null);
          const location = locationFor(branchId);
          if (!branchId || !location) return fail("authorized_branch_required");
          const sku = String(args.p_sku).trim().toUpperCase();
          if (state.products.some((product) => product.record.sku.toUpperCase() === sku)) return fail("duplicate key value");
          const retail = toCents(args.p_retail_price as number);
          const wholesale = toCents(args.p_wholesale_price as number);
          const quantity = Math.round(Number(args.p_initial_quantity) * 1000);
          const minimum = Math.round(Number(args.p_min_stock ?? 0) * 1000);
          if (retail <= 0 || wholesale <= 0 || !(quantity >= 0) || !(minimum >= 0)) return fail("invalid_product_amount_or_quantity");
          const id = crypto.randomUUID();
          const now = new Date().toISOString();
          state.products.push({
            record: { id, organization_id: "org-demo", name: String(args.p_name).trim(), sku, description: null, allows_fractional_quantity: false, reorder_level: "0", is_active: true, created_by: profile?.id ?? "", created_at: now, updated_at: now },
            unitId: crypto.randomUUID(),
            unitName: String(args.p_unit_name),
            unitAbbreviation: String(args.p_unit_abbreviation),
            retailCents: retail,
            wholesaleCents: wholesale,
            // Only the Owner may set a cost; operators leave it at zero until a purchase is recorded.
            costCents: profile?.role === "owner" ? toCents((args.p_unit_cost as number | undefined) ?? 0) : 0,
          });
          if (minimum > 0) state.thresholds[`${branchId}|${id}`] = minimum;
          if (quantity > 0) {
            state.stock[`${location.id}|${id}`] = quantity;
            state.stockUpdatedAt[`${location.id}|${id}`] = now;
          }
          save();
          return ok(id);
        }
        case "save_supplier": {
          if (ownerOnly()) return fail("owner_required");
          const name = String(args.p_name).trim();
          const phone = String(args.p_phone).trim();
          if (name.length < 2 || phone.length < 5) return fail("invalid_supplier");
          const clean = (value: unknown) => (String(value ?? "").trim() || null);
          const duplicate = state.suppliers.some((entry) => entry.name.toLowerCase() === name.toLowerCase() && entry.id !== args.p_id);
          if (duplicate) return fail("duplicate key value");
          const existing = state.suppliers.find((entry) => entry.id === args.p_id);
          if (args.p_id && !existing) return fail("supplier_not_found");
          const fields = { name, phone, contact_person: clean(args.p_contact_person), email: clean(args.p_email), address: clean(args.p_address), payment_terms: clean(args.p_payment_terms) };
          if (existing) {
            Object.assign(existing, fields);
            save();
            return ok(existing.id);
          }
          const id = crypto.randomUUID();
          state.suppliers.push({ id, organization_id: "org-demo", is_active: true, created_at: new Date().toISOString(), ...fields });
          save();
          return ok(id);
        }
        case "record_purchase": {
          if (ownerOnly()) return fail("owner_required");
          const transactionId = String(args.p_client_transaction_id);
          if (state.transactions[transactionId]) return ok(state.transactions[transactionId]);
          const quantity = Math.round(Number(args.p_quantity) * 1000);
          const unitCost = toCents(args.p_unit_cost as number);
          if (!(quantity > 0) || !(unitCost >= 0)) return fail("invalid_product_amount_or_quantity");
          if (!state.suppliers.some((entry) => entry.id === args.p_supplier_id && entry.is_active)) return fail("supplier_not_found");
          const product = state.products.find((entry) => entry.record.id === args.p_product_id);
          if (!product) return fail("product_not_found");
          const branchId = (args.p_branch_id as string | null) ?? null;
          const location = branchId ? locationFor(branchId) : state.locations.find((entry) => entry.type === "warehouse");
          if (!location) return fail("authorized_branch_required");
          const onHand = Object.entries(state.stock)
            .filter(([key]) => key.endsWith(`|${product.record.id}`))
            .reduce((sum, [, value]) => sum + value, 0);
          // Weighted-average cost across every location, matching the SQL record_purchase function.
          product.costCents = onHand <= 0 ? unitCost : Math.round((onHand * product.costCents + quantity * unitCost) / (onHand + quantity));
          const key = `${location.id}|${product.record.id}`;
          state.stock[key] = (state.stock[key] ?? 0) + quantity;
          const now = new Date().toISOString();
          state.stockUpdatedAt[key] = now;
          const id = crypto.randomUUID();
          state.purchases.unshift({
            id,
            organization_id: "org-demo",
            supplier_id: String(args.p_supplier_id),
            product_id: product.record.id,
            location_id: location.id,
            quantity: String(quantity / 1000),
            unit_cost: centsToString(unitCost),
            total_cost: centsToString(lineCents(quantity, unitCost)),
            reference: String(args.p_reference ?? "").trim() || null,
            created_at: now,
          });
          state.transactions[transactionId] = id;
          save();
          return ok(id);
        }
        case "get_product_catalog": {
          if (!profile) return fail("not_authenticated");
          const branchId = visibleBranchId((args.p_branch_id as string | null) ?? null);
          const scopedLocations = state.locations.filter((entry) => !branchId || entry.branchId === branchId);
          const rows = [...state.products]
            .sort((a, b) => Number(b.record.is_active) - Number(a.record.is_active) || a.record.name.localeCompare(b.record.name))
            .map((product) => ({
              product_id: product.record.id,
              name: product.record.name,
              sku: product.record.sku,
              unit_abbreviation: product.unitAbbreviation,
              is_active: product.record.is_active,
              retail_price: centsToString(product.retailCents),
              wholesale_price: centsToString(product.wholesaleCents),
              previous_retail_price: product.previousRetailCents != null ? centsToString(product.previousRetailCents) : null,
              price_changed_at: product.priceChangedAt ?? null,
              quantity: String(scopedLocations.reduce((sum, entry) => sum + (state.stock[`${entry.id}|${product.record.id}`] ?? 0), 0) / 1000),
              unit_cost: profile.role === "owner" ? centsToString(product.costCents) : null,
              has_history: (state.soldProductIds ?? []).includes(product.record.id) || state.purchases.some((entry) => entry.product_id === product.record.id),
            }));
          return ok(rows);
        }
        case "update_product_price": {
          if (!profile) return fail("active_profile_required");
          const product = state.products.find((entry) => entry.record.id === args.p_product_id);
          if (!product) return fail("product_not_found");
          const retail = toCents(args.p_retail_price as number);
          const wholesale = toCents(args.p_wholesale_price as number);
          if (!(retail > 0) || !(wholesale > 0)) return fail("invalid_product_amount_or_quantity");
          product.previousRetailCents = product.retailCents;
          product.priceChangedAt = new Date().toISOString();
          product.retailCents = retail;
          product.wholesaleCents = wholesale;
          save();
          return ok(null);
        }
        case "adjust_stock": {
          if (!profile) return fail("not_authenticated");
          const branchId = visibleBranchId((args.p_branch_id as string | null) ?? null);
          const location = locationFor(branchId);
          if (!location) return fail("authorized_branch_required");
          const newQuantity = Math.round(Number(args.p_new_quantity) * 1000);
          if (!(newQuantity >= 0)) return fail("invalid_product_amount_or_quantity");
          if (String(args.p_reason ?? "").trim().length < 3) return fail("reason_required");
          const key = `${location.id}|${args.p_product_id}`;
          const transactionId = String(args.p_client_transaction_id);
          if (state.transactions[transactionId]) return ok(String((state.stock[key] ?? 0) / 1000));
          if (!state.products.some((entry) => entry.record.id === args.p_product_id && entry.record.is_active)) return fail("product_not_found");
          state.stock[key] = newQuantity;
          state.stockUpdatedAt[key] = new Date().toISOString();
          state.transactions[transactionId] = "adjustment";
          save();
          return ok(String(newQuantity / 1000));
        }
        case "delete_product": {
          if (!profile) return fail("active_profile_required");
          const index = state.products.findIndex((entry) => entry.record.id === args.p_product_id);
          if (index < 0) return fail("product_not_found");
          const product = state.products[index];
          const hasHistory = (state.soldProductIds ?? []).includes(product.record.id) || state.purchases.some((entry) => entry.product_id === product.record.id)
            || Object.keys(state.stock).some((key) => key.endsWith(`|${product.record.id}`));
          if (hasHistory) {
            product.record.is_active = false;
            product.record.updated_at = new Date().toISOString();
            save();
            return ok("archived");
          }
          state.products.splice(index, 1);
          for (const key of Object.keys(state.stock)) if (key.endsWith(`|${product.record.id}`)) delete state.stock[key];
          for (const key of Object.keys(state.thresholds)) if (key.endsWith(`|${product.record.id}`)) delete state.thresholds[key];
          save();
          return ok("deleted");
        }
        case "restore_product": {
          if (ownerOnly()) return fail("owner_required");
          const product = state.products.find((entry) => entry.record.id === args.p_product_id);
          if (!product) return fail("product_not_found");
          product.record.is_active = true;
          save();
          return ok(null);
        }
        case "bootstrap_organization":
          return fail("organization_already_configured");
        default:
          return fail(`unknown_function_${name}`);
      }
    });
  }

  const auth = {
    getSession: () => Promise.resolve({ data: { session: currentSession() }, error: null }),
    onAuthStateChange: (callback: (event: string, session: unknown) => void) => {
      listeners.add(callback);
      return { data: { subscription: { unsubscribe: () => void listeners.delete(callback) } } };
    },
    signInWithPassword: ({ email, password }: { email: string; password: string }) => {
      const profile = state.profiles.find((item) => item.email === email.trim().toLowerCase());
      if (!profile || password !== (profile.password ?? DEMO_PASSWORD)) return Promise.resolve({ data: { session: null }, error: { message: "Invalid login credentials" } });
      storage.setItem(SESSION_KEY, profile.id);
      notify("SIGNED_IN");
      return Promise.resolve({ data: { session: currentSession() }, error: null });
    },
    signUp: ({ email, password, options }: { email: string; password: string; options?: { data?: Record<string, string> } }) => {
      const address = email.trim().toLowerCase();
      if (state.profiles.some((item) => item.email === address)) return Promise.resolve({ data: { user: null, session: null }, error: { message: "User already registered" } });
      const meta = options?.data ?? {};
      const branch = state.branches.find((item) => item.id === meta.requested_branch_id && item.is_active);
      if (meta.signup_role !== "branch_operator" || !branch) return Promise.resolve({ data: { user: null, session: null }, error: { message: "Choose a branch to register for." } });
      const id = crypto.randomUUID();
      state.profiles.push({
        id,
        email: address,
        username: meta.username?.trim() || null,
        normalized_username: meta.username?.trim().toLowerCase() || null,
        password,
        organization_id: "org-demo",
        full_name: (meta.full_name ?? "").trim(),
        phone: meta.phone?.trim() || null,
        role: "branch_operator",
        branch_id: branch.id,
        is_active: false,
        approval_status: "pending",
      });
      save();
      storage.setItem(SESSION_KEY, id);
      notify("SIGNED_IN");
      return Promise.resolve({ data: { user: { id, email: address }, session: currentSession() }, error: null });
    },
    signOut: () => {
      storage.removeItem(SESSION_KEY);
      notify("SIGNED_OUT");
      return Promise.resolve({ error: null });
    },
    resetPasswordForEmail: () => Promise.resolve({ data: {}, error: null }),
  };

  return { auth, from: table, rpc } as unknown as DemoClient;
}

export function resetDemoData(storage: Storage = globalThis.localStorage): void {
  storage.removeItem(STATE_KEY);
}
