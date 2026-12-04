import type { Branch, CustomerDebtRecord, CustomerRecord, Profile, ProductRecord, SaleRecord, SettlementMethod, SupplierPurchaseRecord, SupplierRecord } from "../database.types";

export const DEMO_PASSWORD = "demo1234";
export const DEMO_ORG_ID = "org-demo";

export interface DemoProduct {
  record: ProductRecord;
  unitId: string;
  unitName: string;
  unitAbbreviation: string;
  retailCents: number;
  wholesaleCents: number;
  costCents: number;
  previousRetailCents?: number | null;
  priceChangedAt?: string | null;
}

export interface DemoLocation {
  id: string;
  branchId: string | null;
  name: string;
  type: "branch" | "warehouse";
}

export interface DemoSale extends SaleRecord {
  customer_id: string | null;
  cost_cents: number;
  settlements: Array<{ method: SettlementMethod; cents: number }>;
}

export interface DemoState {
  profiles: Array<Profile & { email: string; password?: string }>;
  branches: Branch[];
  locations: DemoLocation[];
  products: DemoProduct[];
  // Keyed by `${locationId}|${productId}`; quantities are stored in thousandths of a unit.
  stock: Record<string, number>;
  stockUpdatedAt: Record<string, string>;
  customers: CustomerRecord[];
  debts: CustomerDebtRecord[];
  sales: DemoSale[];
  suppliers: SupplierRecord[];
  purchases: SupplierPurchaseRecord[];
  // Keyed by `${branchId}|${productId}`; thousandths of a unit. Falls back to the product reorder level.
  thresholds: Record<string, number>;
  transactions: Record<string, string>;
  // Products that appeared on a sale; such products can only be archived, never deleted.
  soldProductIds?: string[];
  receiptSeq: number;
}

export const centsToString = (cents: number): string => (cents / 100).toFixed(2);

export function lineCents(quantityThousandths: number, priceCents: number): number {
  return Math.floor((quantityThousandths * priceCents + 500) / 1000);
}

export const branchPrefix = (name: string): string => name.slice(0, 3).toUpperCase();

const DAY = 86_400_000;
const MIN_PER_DAY = 24 * 60;

// name, sku, unit, abbreviation, retail, wholesale, cost, fractional, reorder level, stock [kariakoo, mbezi, temeke, warehouse]
const productSeed: Array<[string, string, string, string, number, number, number, boolean, number, number[]]> = [
  ["Portland cement 50kg", "CEM-50", "Bag", "bag", 18500, 17500, 16000, false, 40, [120, 60, 8, 600]],
  ["Roofing sheet 3m G28", "ROOF-3M", "Sheet", "sht", 32000, 30000, 27500, false, 30, [90, 45, 70, 400]],
  ["Iron bar 12mm", "IRON-12", "Piece", "pc", 24000, 23000, 20500, false, 50, [150, 80, 95, 500]],
  ["Nails 3 inch", "NAIL-3", "Kilogram", "kg", 4500, 4000, 3200, true, 25, [85.5, 40, 12.5, 300]],
  ["White paint 20L", "PAINT-W20", "Bucket", "bkt", 85000, 80000, 70000, false, 10, [18, 6, 9, 60]],
  ["PVC pipe 4 inch", "PVC-4", "Piece", "pc", 15000, 14000, 11500, false, 20, [44, 30, 3, 120]],
  ["Padlock 50mm", "LOCK-50", "Piece", "pc", 6500, 5500, 4000, false, 15, [60, 35, 28, 150]],
  ["Binding wire", "WIRE-BND", "Roll", "roll", 38000, 35000, 30000, false, 10, [25, 14, 17, 80]],
  ["Claw hammer", "HAM-01", "Piece", "pc", 12000, 10500, 8000, false, 10, [22, 12, 15, 50]],
  ["Electrical cable 2.5mm", "CAB-25", "Metre", "m", 2800, 2500, 2000, true, 100, [420, 260, 180, 1500]],
];

// name, phone, email
const customerSeed: Array<[string, string | null, string | null]> = [
  ["Juma Construction Ltd", "+255712345678", "accounts@jumaconstruction.example"],
  ["Asha Mwakyusa", "+255754111222", null],
  ["Baraka Builders", "+255688333444", "baraka@builders.example"],
  ["Neema Hardware Retail", "+255765555666", null],
];

interface SaleSeed {
  branch: 0 | 1 | 2;
  minutesAgo: number;
  items: Array<[string, string]>;
  collect: "full" | number;
  method: SettlementMethod;
  customer?: number;
}

const saleSeed: SaleSeed[] = [
  { branch: 0, minutesAgo: 10, items: [["LOCK-50", "2"]], collect: 0, method: "cash", customer: 1 },
  { branch: 0, minutesAgo: 25, items: [["CEM-50", "10"], ["NAIL-3", "2.5"]], collect: "full", method: "cash" },
  { branch: 0, minutesAgo: 70, items: [["PAINT-W20", "2"], ["HAM-01", "1"]], collect: "full", method: "mpesa" },
  { branch: 1, minutesAgo: 95, items: [["ROOF-3M", "12"]], collect: 200_000, method: "cash", customer: 0 },
  { branch: 2, minutesAgo: 140, items: [["IRON-12", "20"], ["WIRE-BND", "2"]], collect: "full", method: "bank_transfer" },
  { branch: 0, minutesAgo: 180, items: [["LOCK-50", "3"]], collect: "full", method: "airtel_money" },
  { branch: 0, minutesAgo: MIN_PER_DAY + 60, items: [["CEM-50", "30"]], collect: 300_000, method: "bank_transfer", customer: 2 },
  { branch: 1, minutesAgo: MIN_PER_DAY + 200, items: [["PVC-4", "6"], ["CAB-25", "40"]], collect: "full", method: "cash" },
  { branch: 2, minutesAgo: 2 * MIN_PER_DAY + 90, items: [["ROOF-3M", "8"]], collect: "full", method: "mixx_by_yas" },
  { branch: 0, minutesAgo: 3 * MIN_PER_DAY + 30, items: [["IRON-12", "15"]], collect: 100_000, method: "cash", customer: 1 },
  { branch: 1, minutesAgo: 4 * MIN_PER_DAY + 150, items: [["PAINT-W20", "3"]], collect: "full", method: "halopesa" },
  { branch: 0, minutesAgo: 5 * MIN_PER_DAY + 45, items: [["NAIL-3", "10"], ["HAM-01", "4"]], collect: "full", method: "cash" },
];

export function createSeedState(now = Date.now()): DemoState {
  const iso = (offsetMs = 0) => new Date(now - offsetMs).toISOString();
  const branches: Branch[] = ["Kariakoo", "Mbezi", "Temeke"].map((name) => ({
    id: `branch-${name.toLowerCase()}`,
    organization_id: DEMO_ORG_ID,
    name,
    is_active: true,
  }));
  const locations: DemoLocation[] = [
    ...branches.map((branch) => ({ id: `loc-${branch.id}`, branchId: branch.id, name: branch.name, type: "branch" as const })),
    { id: "loc-warehouse", branchId: null, name: "Central warehouse", type: "warehouse" as const },
  ];
  const profiles: DemoState["profiles"] = [
    { id: "user-owner", email: "owner@demo.test", username: "amina.owner", normalized_username: "aminaowner", organization_id: DEMO_ORG_ID, full_name: "Amina Mushi", phone: "+255700000001", role: "owner", branch_id: null, is_active: true, approval_status: "approved" },
    { id: "user-operator", email: "operator@demo.test", username: "hassan.operator", normalized_username: "hassanoperator", organization_id: DEMO_ORG_ID, full_name: "Hassan Selemani", phone: "+255700000002", role: "branch_operator", branch_id: branches[0].id, is_active: true, approval_status: "approved" },
    { id: "user-pending", email: "grace@demo.test", username: "grace.temba", normalized_username: "gracetemba", organization_id: DEMO_ORG_ID, full_name: "Grace Temba", phone: "+255700000003", role: "branch_operator", branch_id: branches[1].id, is_active: false, approval_status: "pending" },
  ];

  const stock: Record<string, number> = {};
  const stockUpdatedAt: Record<string, string> = {};
  const products: DemoProduct[] = productSeed.map(([name, sku, unit, abbreviation, retail, wholesale, cost, fractional, reorder, quantities], index) => {
    const id = `product-${sku.toLowerCase()}`;
    quantities.forEach((quantity, locationIndex) => {
      const key = `${locations[locationIndex].id}|${id}`;
      stock[key] = Math.round(quantity * 1000);
      stockUpdatedAt[key] = iso((index + 1) * 3_600_000);
    });
    return {
      record: {
        id,
        organization_id: DEMO_ORG_ID,
        name,
        sku,
        description: null,
        allows_fractional_quantity: fractional,
        reorder_level: String(reorder),
        is_active: true,
        created_by: "user-owner",
        created_at: iso(30 * DAY),
        updated_at: iso(30 * DAY),
      },
      unitId: `unit-${sku.toLowerCase()}`,
      unitName: unit,
      unitAbbreviation: abbreviation,
      retailCents: retail * 100,
      wholesaleCents: wholesale * 100,
      costCents: cost * 100,
    };
  });

  const customers: CustomerRecord[] = customerSeed.map(([full_name, phone, email], index) => ({
    id: `customer-${index + 1}`,
    organization_id: DEMO_ORG_ID,
    full_name,
    phone_normalized: phone,
    email,
    address: null,
    customer_type: "retail",
    is_active: true,
    created_by: "user-owner",
    created_at: iso(20 * DAY),
  }));

  const supplierSeed: Array<[string, string, string, string, string, string]> = [
    ["Twiga Cement Distributors", "Rehema Mollel", "+255713100200", "sales@twiga-dist.example", "Nyerere Road, Dar es Salaam", "30 days"],
    ["Steel & Iron Importers Ltd", "Peter Kimaro", "+255754300400", "orders@steeliron.example", "Port Area, Dar es Salaam", "Cash on delivery"],
    ["Rangi Paints Wholesale", "Zainab Said", "+255688500600", "", "Pugu Road, Dar es Salaam", "14 days"],
  ];
  const suppliers: SupplierRecord[] = supplierSeed.map(([name, contact, phone, email, address, terms], index) => ({
    id: `supplier-${index + 1}`,
    organization_id: DEMO_ORG_ID,
    name,
    contact_person: contact,
    phone,
    email: email || null,
    address,
    payment_terms: terms,
    is_active: true,
    created_at: iso(25 * DAY),
  }));
  const purchaseSeed: Array<[number, string, number, number]> = [
    [0, "CEM-50", 300, 16000],
    [1, "IRON-12", 200, 20500],
    [2, "PAINT-W20", 40, 70000],
  ];
  const purchases: SupplierPurchaseRecord[] = purchaseSeed.map(([supplierIndex, sku, quantity, cost], index) => ({
    id: `purchase-${index + 1}`,
    organization_id: DEMO_ORG_ID,
    supplier_id: suppliers[supplierIndex].id,
    product_id: `product-${sku.toLowerCase()}`,
    location_id: "loc-warehouse",
    quantity: String(quantity),
    unit_cost: centsToString(cost * 100),
    total_cost: centsToString(quantity * cost * 100),
    reference: `INV-${1000 + index}`,
    created_at: iso((10 - index) * DAY),
  }));

  const state: DemoState = { profiles, branches, locations, products, stock, stockUpdatedAt, customers, debts: [], sales: [], suppliers, purchases, thresholds: {}, transactions: {}, soldProductIds: [], receiptSeq: 0 };

  for (const seed of saleSeed) {
    const branch = branches[seed.branch];
    let total = 0;
    let cost = 0;
    for (const [sku, quantity] of seed.items) {
      const product = products.find((item) => item.record.sku === sku)!;
      const thousandths = Math.round(Number(quantity) * 1000);
      if (!state.soldProductIds!.includes(product.record.id)) state.soldProductIds!.push(product.record.id);
      total += lineCents(thousandths, product.retailCents);
      cost += lineCents(thousandths, product.costCents);
    }
    const collected = seed.collect === "full" ? total : seed.collect * 100;
    const credit = total - collected;
    state.receiptSeq += 1;
    const saleId = `sale-seed-${state.receiptSeq}`;
    const createdAt = iso(seed.minutesAgo * 60_000);
    state.sales.push({
      id: saleId,
      receipt_number: `${branchPrefix(branch.name)}-${String(state.receiptSeq).padStart(5, "0")}`,
      total_amount: centsToString(total),
      amount_collected: centsToString(collected),
      credit_amount: centsToString(credit),
      created_at: createdAt,
      status: "completed",
      branch_id: branch.id,
      customer_id: seed.customer !== undefined ? customers[seed.customer].id : null,
      cost_cents: cost,
      settlements: collected > 0 ? [{ method: seed.method, cents: collected }] : [],
    });
    if (credit > 0 && seed.customer !== undefined) {
      state.debts.push({
        id: `debt-seed-${state.receiptSeq}`,
        organization_id: DEMO_ORG_ID,
        customer_id: customers[seed.customer].id,
        branch_id: branch.id,
        sale_id: saleId,
        original_amount: centsToString(credit),
        outstanding_amount: centsToString(credit),
        due_date: new Date(now + 14 * DAY).toISOString().slice(0, 10),
        created_at: createdAt,
      });
    }
  }
  return state;
}
