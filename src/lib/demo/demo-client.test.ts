import { beforeEach, describe, expect, it } from "vitest";
import { createDemoClient } from "./demo-client";
import { DEMO_PASSWORD } from "./demo-seed";

function memory() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}

type Loose = {
  auth: { signInWithPassword(c: { email: string; password: string }): Promise<{ error: unknown }> };
  rpc(name: string, args?: Record<string, unknown>): Promise<{ data: any; error: { message: string } | null }>;
  from(name: string): any;
};

let client: Loose;

async function signIn(email: string) {
  const result = await client.auth.signInWithPassword({ email, password: DEMO_PASSWORD });
  expect(result.error).toBeNull();
}

beforeEach(() => {
  client = createDemoClient(memory() as never) as unknown as Loose;
});

describe("demo backend", () => {
  it("rejects wrong passwords and hides data when signed out", async () => {
    const result = await client.auth.signInWithPassword({ email: "owner@demo.test", password: "nope" });
    expect(result.error).not.toBeNull();
    expect((await client.from("sales").select()).data).toEqual([]);
  });

  it("scopes sales and hides profit for branch operators", async () => {
    await signIn("operator@demo.test");
    const sales = (await client.from("sales").select().order("created_at", { ascending: false })).data as Array<{ branch_id: string }>;
    expect(sales.length).toBeGreaterThan(0);
    expect(new Set(sales.map((sale) => sale.branch_id))).toEqual(new Set(["branch-kariakoo"]));
    const summary = await client.rpc("get_dashboard_summary", { p_day: new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Dar_es_Salaam" }).format(new Date()) });
    expect(summary.data.gross_profit_today).toBeNull();
  });

  it("records a sale once, deducts stock and enforces credit rules", async () => {
    await signIn("operator@demo.test");
    const products = (await client.rpc("get_sellable_products", { p_search: "cement", p_branch_id: null, p_price_type: "retail" })).data;
    const cement = products[0];
    const before = Number(cement.available_quantity);
    const sale = {
      p_branch_id: null,
      p_customer_id: null,
      p_items: [{ product_id: cement.product_id, unit_id: cement.unit_id, quantity: "2" }],
      p_settlements: [{ method: "cash", amount: "37000" }],
      p_client_transaction_id: "txn-1",
      p_due_date: null,
    };
    const first = await client.rpc("create_sale", sale);
    expect(first.data[0].total_amount).toBe("37000.00");
    expect((await client.rpc("create_sale", sale)).data[0].sale_id).toBe(first.data[0].sale_id);
    const after = (await client.rpc("get_sellable_products", { p_search: "cement", p_branch_id: null, p_price_type: "retail" })).data[0];
    expect(Number(after.available_quantity)).toBe(before - 2);

    const credit = await client.rpc("create_sale", { ...sale, p_client_transaction_id: "txn-2", p_settlements: [], p_customer_id: null });
    expect(credit.error?.message).toBe("customer_required_for_credit");
    const noLimit = await client.rpc("create_sale", { ...sale, p_client_transaction_id: "txn-3", p_settlements: [], p_customer_id: "customer-4", p_due_date: null });
    expect(noLimit.error).toBeNull();
    expect(noLimit.data[0].total_amount).toBe("37000.00");
    const tooMuch = await client.rpc("create_sale", {
      ...sale,
      p_client_transaction_id: "txn-4",
      p_items: [{ product_id: cement.product_id, unit_id: cement.unit_id, quantity: "99999" }],
    });
    expect(tooMuch.error?.message).toBe("insufficient_stock");
  });

  it("allocates repayments to open debt and blocks overpayment", async () => {
    await signIn("owner@demo.test");
    const debts = () => client.from("customer_debts").select().eq("customer_id", "customer-1").gt("outstanding_amount", 0);
    const owed = ((await debts()).data as Array<{ outstanding_amount: string }>).reduce((sum, debt) => sum + Number(debt.outstanding_amount), 0);
    const over = await client.rpc("record_debt_repayment", { p_customer_id: "customer-1", p_branch_id: null, p_amount: owed + 1, p_method: "cash", p_client_transaction_id: "r1" });
    expect(over.error?.message).toBe("repayment_exceeds_outstanding_debt");
    const paid = await client.rpc("record_debt_repayment", { p_customer_id: "customer-1", p_branch_id: null, p_amount: owed, p_method: "cash", p_client_transaction_id: "r2" });
    expect(paid.error).toBeNull();
    expect((await debts()).data).toEqual([]);
  });

  it("keeps price history, adjusts stock idempotently and archives or deletes products", async () => {
    await signIn("owner@demo.test");
    const catalog = async (branch: string | null = "branch-kariakoo") =>
      (await client.rpc("get_product_catalog", { p_branch_id: branch })).data as Array<Record<string, any>>;
    const cement = (await catalog()).find((row) => row.sku === "CEM-50")!;
    const rise = Number(cement.retail_price) + 500;
    expect((await client.rpc("update_product_price", { p_product_id: cement.product_id, p_retail_price: rise, p_wholesale_price: rise - 200 })).error).toBeNull();
    const updated = (await catalog()).find((row) => row.sku === "CEM-50")!;
    expect(Number(updated.retail_price)).toBe(rise);
    expect(Number(updated.previous_retail_price)).toBe(Number(cement.retail_price));
    const sellable = (await client.rpc("get_sellable_products", { p_search: "cement", p_branch_id: "branch-kariakoo", p_price_type: "retail" })).data[0];
    expect(Number(sellable.retail_price)).toBe(rise);

    const adjust = { p_branch_id: "branch-kariakoo", p_product_id: cement.product_id, p_new_quantity: 7, p_reason: "Stock count", p_client_transaction_id: "adj-1" };
    expect((await client.rpc("adjust_stock", adjust)).error).toBeNull();
    expect((await client.rpc("adjust_stock", adjust)).error).toBeNull();
    expect(Number((await catalog()).find((row) => row.sku === "CEM-50")!.quantity)).toBe(7);
    expect((await client.rpc("adjust_stock", { ...adjust, p_new_quantity: -1, p_client_transaction_id: "adj-2" })).error?.message).toBe("invalid_product_amount_or_quantity");
    expect((await client.rpc("adjust_stock", { ...adjust, p_reason: " ", p_client_transaction_id: "adj-3" })).error?.message).toBe("reason_required");

    const created = await client.rpc("create_product", {
      p_branch_id: "branch-kariakoo", p_name: "Temp Item", p_sku: "TMP-1", p_unit_name: "Piece", p_unit_abbreviation: "pc",
      p_retail_price: 100, p_wholesale_price: 90, p_initial_quantity: 0, p_min_stock: 0, p_unit_cost: 50,
    });
    expect((await client.rpc("delete_product", { p_product_id: created.data })).data).toBe("deleted");
    expect((await catalog()).some((row) => row.sku === "TMP-1")).toBe(false);

    expect((await client.rpc("delete_product", { p_product_id: cement.product_id })).data).toBe("archived");
    expect((await client.rpc("get_sellable_products", { p_search: "cement", p_branch_id: "branch-kariakoo", p_price_type: "retail" })).data).toHaveLength(0);
    expect((await client.rpc("restore_product", { p_product_id: cement.product_id })).error).toBeNull();
    expect((await catalog()).find((row) => row.sku === "CEM-50")!.is_active).toBe(true);
  });

  it("limits operators to their own branch stock while allowing product maintenance", async () => {
    await signIn("operator@demo.test");
    const rows = (await client.rpc("get_product_catalog", { p_branch_id: null })).data as Array<Record<string, any>>;
    const product = rows[0];
    expect(product.unit_cost).toBeNull();
    const stock = (await client.rpc("get_cross_branch_stock", {})).data as Array<{ location_name: string; location_type: string }>;
    expect(stock.length).toBeGreaterThan(0);
    expect(new Set(stock.map((row) => row.location_type))).toEqual(new Set(["branch"]));
    expect(new Set(stock.map((row) => row.location_name)).size).toBe(1);
    expect((await client.rpc("update_product_price", { p_product_id: product.product_id, p_retail_price: 1, p_wholesale_price: 1 })).error).toBeNull();
    const own = await client.rpc("adjust_stock", { p_branch_id: "branch-mbezi", p_product_id: product.product_id, p_new_quantity: 4, p_reason: "Recount", p_client_transaction_id: "op-1" });
    expect(own.error).toBeNull();
    const after = (await client.rpc("get_product_catalog", { p_branch_id: "branch-mbezi" })).data as Array<Record<string, any>>;
    expect(Number(after.find((row) => row.product_id === product.product_id)!.quantity)).toBe(4);
    expect((await client.rpc("delete_product", { p_product_id: product.product_id })).error).toBeNull();
  });

  it("limits operator debt visibility and repayments to their own branch", async () => {
    await signIn("owner@demo.test");
    const allDebts = (await client.from("customer_debts").select()).data as Array<{ customer_id: string; branch_id: string; outstanding_amount: string }>;
    expect(new Set(allDebts.map((debt) => debt.branch_id)).size).toBeGreaterThan(1);
    await signIn("operator@demo.test");
    const debts = (await client.from("customer_debts").select()).data as typeof allDebts;
    expect(debts.length).toBeGreaterThan(0);
    expect(new Set(debts.map((debt) => debt.branch_id))).toEqual(new Set(["branch-kariakoo"]));
    const otherDebt = allDebts.find((debt) => debt.branch_id !== "branch-kariakoo" && !debts.some((own) => own.customer_id === debt.customer_id));
    expect(otherDebt).toBeDefined();
    const result = await client.rpc("record_scoped_debt_repayment", {
      p_customer_id: otherDebt!.customer_id, p_branch_id: "branch-mbezi", p_debt_branch_id: "branch-mbezi",
      p_amount: 1, p_method: "cash", p_client_transaction_id: "other-branch-repayment",
    });
    expect(result.error?.message).toBe("repayment_exceeds_outstanding_debt");
    const editOther = await client.rpc("update_customer_details", {
      p_customer_id: otherDebt!.customer_id, p_full_name: "Other branch", p_phone: null, p_email: null,
    });
    expect(editOther.error?.message).toBe("customer_not_found");
    const editOwn = await client.rpc("update_customer_details", {
      p_customer_id: debts[0].customer_id, p_full_name: "Updated customer", p_phone: "+255 699 999 991", p_email: null,
    });
    expect(editOwn.error).toBeNull();
    const updated = (await client.from("customers").select().eq("id", debts[0].customer_id)).data[0];
    expect(updated.full_name).toBe("Updated customer");
    expect(updated.phone_normalized).toBe("+255699999991");
  });

  it("lets operators add products without seeing or setting cost, but not manage suppliers", async () => {
    await signIn("operator@demo.test");
    const created = await client.rpc("create_product", {
      p_branch_id: "branch-mbezi", p_name: "Test Hinge", p_sku: "HNG-1", p_unit_name: "Piece", p_unit_abbreviation: "pc",
      p_retail_price: 1000, p_wholesale_price: 800, p_initial_quantity: 3, p_min_stock: 5, p_unit_cost: 999,
    });
    expect(created.error).toBeNull();
    const found = (await client.rpc("get_sellable_products", { p_search: "hinge", p_branch_id: null, p_price_type: "retail" })).data;
    expect(found).toHaveLength(1);
    expect(Number(found[0].available_quantity)).toBe(3);
    const levels = (await client.rpc("get_stock_levels", { p_branch_id: null })).data as Array<{ sku: string; status: string; branch_id: string }>;
    expect(levels.find((level) => level.sku === "HNG-1")?.status).toBe("low");
    expect(new Set(levels.map((level) => level.branch_id))).toEqual(new Set(["branch-kariakoo"]));
    const supplier = await client.rpc("save_supplier", { p_id: null, p_name: "X", p_contact_person: "", p_phone: "1", p_email: "", p_address: "", p_payment_terms: "" });
    expect(supplier.error).not.toBeNull();
    expect((await client.from("suppliers").select()).data).toEqual([]);
  });

  it("records purchases with stock increase and lets staff set stock-out limits", async () => {
    await signIn("owner@demo.test");
    const supplierId = ((await client.from("suppliers").select()).data as Array<{ id: string }>)[0].id;
    const cement = (await client.rpc("get_sellable_products", { p_search: "cement", p_branch_id: "branch-kariakoo", p_price_type: "retail" })).data[0];
    const before = Number(cement.available_quantity);
    const args = { p_supplier_id: supplierId, p_product_id: cement.product_id, p_branch_id: "branch-kariakoo", p_quantity: 10, p_unit_cost: 12000, p_reference: "INV-1", p_client_transaction_id: "p1" };
    expect((await client.rpc("record_purchase", args)).error).toBeNull();
    expect((await client.rpc("record_purchase", args)).error).toBeNull();
    const after = (await client.rpc("get_sellable_products", { p_search: "cement", p_branch_id: "branch-kariakoo", p_price_type: "retail" })).data[0];
    expect(Number(after.available_quantity)).toBe(before + 10);

    const threshold = await client.rpc("set_stock_threshold", { p_branch_id: "branch-kariakoo", p_product_id: cement.product_id, p_min_quantity: 100000 });
    expect(threshold.error).toBeNull();
    const levels = (await client.rpc("get_stock_levels", { p_branch_id: "branch-kariakoo" })).data as Array<{ product_id: string; status: string; minimum: string }>;
    expect(levels.find((level) => level.product_id === cement.product_id)?.status).toBe("low");
    expect((await client.rpc("set_stock_threshold", { p_branch_id: "branch-kariakoo", p_product_id: cement.product_id, p_min_quantity: -1 })).error?.message).toBe("threshold_must_not_be_negative");
  });

  it("requires Owner approval before a registered operator can use the system", async () => {
    const auth = (client as unknown as { auth: { signUp(c: unknown): Promise<{ error: unknown }> } }).auth;
    const signedUp = await auth.signUp({
      email: "new@demo.test", password: "secret123",
      options: { data: { signup_role: "branch_operator", requested_branch_id: "branch-mbezi", full_name: "New Person", phone: "0700" } },
    });
    expect(signedUp.error).toBeNull();
    expect((await client.rpc("get_sellable_products", { p_search: "", p_branch_id: null, p_price_type: "retail" })).error?.message).toBe("active_profile_required");

    await signIn("owner@demo.test");
    const pending = ((await client.from("profiles").select()).data as Array<{ id: string; full_name: string; approval_status: string }>).find((p) => p.full_name === "New Person");
    expect(pending?.approval_status).toBe("pending");
    const clash = await client.rpc("review_operator_access", { p_profile_id: pending!.id, p_decision: "approve", p_branch_id: "branch-kariakoo" });
    expect(clash.error?.message).toBe("branch_already_has_active_operator");
    expect((await client.rpc("review_operator_access", { p_profile_id: pending!.id, p_decision: "approve", p_branch_id: "branch-mbezi" })).error).toBeNull();
  });
});
