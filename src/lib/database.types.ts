export type AppRole = "owner" | "branch_operator";
export type SettlementMethod =
  | "cash"
  | "bank_transfer"
  | "mpesa"
  | "mixx_by_yas"
  | "airtel_money"
  | "halopesa"
  | "other";

export interface Profile {
  id: string;
  organization_id: string;
  full_name: string;
  username?: string | null;
  normalized_username?: string | null;
  email: string | null;
  phone: string | null;
  role: AppRole;
  branch_id: string | null;
  is_active: boolean;
  approval_status: ApprovalStatus;
}

export type ApprovalStatus = "pending" | "approved" | "rejected";

export interface SupplierRecord {
  id: string;
  organization_id: string;
  name: string;
  contact_person: string | null;
  phone: string;
  email: string | null;
  address: string | null;
  payment_terms: string | null;
  is_active: boolean;
  created_at: string;
}

export interface SupplierPurchaseRecord {
  id: string;
  organization_id: string;
  supplier_id: string;
  product_id: string;
  location_id: string;
  quantity: string;
  unit_cost: string;
  total_cost: string;
  reference: string | null;
  created_at: string;
}

export interface ProductCatalogRow {
  product_id: string;
  name: string;
  sku: string;
  unit_abbreviation: string;
  is_active: boolean;
  retail_price: string | null;
  wholesale_price: string | null;
  previous_retail_price: string | null;
  price_changed_at: string | null;
  quantity: string;
  unit_cost: string | null;
  has_history: boolean;
}

export interface StockLevelRecord {
  product_id: string;
  product_name: string;
  sku: string;
  branch_id: string;
  branch_name: string;
  unit_abbreviation: string;
  available: string;
  minimum: string;
  suggested_reorder: string;
  warehouse_available: string;
  status: "out" | "low" | "ok";
}

export type OperatorDecision = "approve" | "reject" | "deactivate" | "reactivate";

export interface Branch {
  id: string;
  name: string;
  organization_id: string;
  is_active: boolean;
}

export interface SellableProduct {
  product_id: string;
  name: string;
  sku: string;
  unit_id: string;
  unit_name: string;
  conversion_factor: string;
  retail_price: string;
  wholesale_price: string | null;
  available_quantity: string;
}

export interface DashboardSummary {
  role: AppRole;
  sales_today: string;
  transactions_today: number;
  cash_collected_today: string;
  mobile_collected_today: string;
  bank_collected_today: string;
  new_debt_today: string;
  debt_repayments_today: string;
  credit_sales_today: string;
  outstanding_debt: string;
  gross_profit_today: string | null;
  operating_expenses_today: string | null;
  cash_expenses_today: string;
}

export interface ExpenseCategoryRecord {
  id: string;
  organization_id: string;
  name: string;
  is_active: boolean;
  created_by: string;
  created_at: string;
}

export interface DailyExpenseRecord {
  id: string;
  organization_id: string;
  branch_id: string;
  category_id: string;
  reference_number: string;
  expense_date: string;
  description: string;
  amount: string;
  payment_method: "cash" | "mpesa" | "mixx_by_yas" | "tigo_pesa" | "airtel_money" | "halopesa" | "bank_transfer" | "other";
  paid_to: string | null;
  receipt_url: string | null;
  notes: string | null;
  approval_status: "pending" | "approved" | "rejected" | "cancelled";
  approved_by: string | null;
  approved_at: string | null;
  rejection_reason: string | null;
  recorded_by: string;
  client_transaction_id: string;
  cancelled_at: string | null;
  cancellation_reason: string | null;
  created_at: string;
}

export interface SaleRecord {
  id: string;
  receipt_number: string;
  total_amount: string;
  amount_collected: string;
  credit_amount: string;
  created_at: string;
  status: "completed" | "reversed";
  branch_id: string;
}

export interface ProductRecord {
  id: string;
  organization_id: string;
  name: string;
  sku: string;
  description: string | null;
  allows_fractional_quantity: boolean;
  reorder_level: string;
  is_active: boolean;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface CustomerRecord {
  id: string;
  organization_id: string;
  full_name: string;
  phone_normalized: string | null;
  email: string | null;
  address: string | null;
  customer_type: string;
  is_active: boolean;
  created_by: string;
  created_at: string;
}

export interface InventoryLocationRecord {
  id: string;
  organization_id: string;
  branch_id: string | null;
  name: string;
  location_type: "branch" | "warehouse";
  is_active: boolean;
  created_at: string;
}

export interface StockTransferRecord {
  id: string;
  organization_id: string;
  source_location_id: string;
  destination_location_id: string;
  transfer_reference: string;
  status: "draft" | "dispatched" | "partially_received" | "received" | "cancelled";
  created_by: string;
  dispatched_by: string | null;
  dispatched_at: string | null;
  received_by: string | null;
  received_at: string | null;
  notes: string | null;
  client_transaction_id: string;
  created_at: string;
}

export interface StockTransferItemRecord {
  id: string;
  transfer_id: string;
  product_id: string;
  requested_quantity: string;
  dispatched_quantity: string;
  received_quantity: string;
  damaged_quantity: string;
  missing_quantity: string;
}

export interface StockBalanceRecord {
  organization_id: string;
  location_id: string;
  product_id: string;
  quantity: string;
  updated_at: string;
}

export interface CrossBranchStockRecord {
  product_id: string;
  product_name: string;
  sku: string;
  location_name: string;
  location_type: "branch" | "warehouse";
  quantity: string;
  unit_abbreviation: string;
  last_updated: string;
}

export interface CustomerDebtRecord {
  id: string;
  organization_id: string;
  customer_id: string;
  branch_id: string;
  sale_id: string | null;
  original_amount: string;
  outstanding_amount: string;
  due_date: string | null;
  created_at: string;
}

type Table<Row, Insert = Partial<Row>, Update = Partial<Insert>> = {
  Row: { [K in keyof Row]: Row[K] };
  Insert: { [K in keyof Insert]: Insert[K] };
  Update: { [K in keyof Update]: Update[K] };
  Relationships: [];
};

export interface Database {
  public: {
    Tables: {
      profiles: Table<Profile>;
      branches: Table<Branch>;
      sales: Table<SaleRecord>;
      products: Table<ProductRecord>;
      customers: Table<CustomerRecord>;
      inventory_locations: Table<InventoryLocationRecord>;
      stock_balances: Table<StockBalanceRecord>;
      customer_debts: Table<CustomerDebtRecord>;
      suppliers: Table<SupplierRecord>;
      supplier_purchases: Table<SupplierPurchaseRecord>;
      stock_transfers: Table<StockTransferRecord>;
      stock_transfer_items: Table<StockTransferItemRecord>;
      expense_categories: Table<ExpenseCategoryRecord>;
      daily_expenses: Table<DailyExpenseRecord>;
    };
    Views: Record<string, never>;
    Functions: {
      create_owner_invitation: {
        Args: { p_full_name: string; p_username: string; p_email: string };
        Returns: Array<{ invitation_id: string; activation_token: string }>;
      };
      resolve_login_identifier: {
        Args: { p_identifier: string };
        Returns: Array<{ identifier: string; identifier_type: "email" | "phone" }>;
      };
      create_stock_transfer: {
        Args: { p_destination_branch_id: string; p_items: Array<{ product_id: string; quantity: number }>; p_notes?: string | null; p_client_transaction_id: string };
        Returns: string;
      };
      dispatch_stock_transfer: {
        Args: { p_transfer_id: string };
        Returns: null;
      };
      receive_stock_transfer: {
        Args: { p_transfer_id: string; p_items: Array<{ product_id: string; received_quantity: number; damaged_quantity: number; missing_quantity: number }>; p_notes?: string | null };
        Returns: null;
      };
      bootstrap_organization: {
        Args: { p_name: string; p_phone: string; p_branch_names: string[]; p_owner_name: string };
        Returns: string;
      };
      get_dashboard_summary: {
        Args: { p_day?: string; p_branch_id?: string | null };
        Returns: DashboardSummary;
      };
      get_sellable_products: {
        Args: {
          p_search: string;
          p_branch_id: string | null;
          p_price_type: "retail" | "wholesale";
        };
        Returns: SellableProduct[];
      };
      create_sale: {
        Args: {
          p_branch_id: string | null;
          p_customer_id: string | null;
          p_items: Array<{ product_id: string; unit_id: string; quantity: string }>;
          p_settlements: Array<{ method: SettlementMethod; amount: string }>;
          p_client_transaction_id: string;
          p_due_date: string | null;
        };
        Returns: Array<{
          sale_id: string;
          receipt_number: string;
          total_amount: string;
          amount_collected: string;
          credit_amount: string;
        }>;
      };
      create_product: {
        Args: {
          p_branch_id: string | null;
          p_name: string;
          p_sku: string;
          p_unit_name: string;
          p_unit_abbreviation: string;
          p_retail_price: number;
          p_wholesale_price: number;
          p_initial_quantity: number;
          p_min_stock: number;
          p_unit_cost?: number;
        };
        Returns: string;
      };
      register_customer: {
        Args: { p_full_name: string; p_phone?: string | null; p_email?: string | null };
        Returns: string;
      };
      update_customer_details: {
        Args: { p_customer_id: string; p_full_name: string; p_phone: string | null; p_email: string | null };
        Returns: undefined;
      };
      list_signup_branches: {
        Args: Record<string, never>;
        Returns: Array<{ id: string; name: string }>;
      };
      review_operator_access: {
        Args: { p_profile_id: string; p_decision: OperatorDecision; p_branch_id?: string | null };
        Returns: undefined;
      };
      get_product_catalog: {
        Args: { p_branch_id?: string | null };
        Returns: ProductCatalogRow[];
      };
      update_product_price: {
        Args: { p_product_id: string; p_retail_price: number; p_wholesale_price: number };
        Returns: undefined;
      };
      adjust_stock: {
        Args: { p_branch_id: string | null; p_product_id: string; p_new_quantity: number; p_reason: string; p_client_transaction_id: string };
        Returns: string;
      };
      delete_product: {
        Args: { p_product_id: string };
        Returns: "deleted" | "archived";
      };
      restore_product: {
        Args: { p_product_id: string };
        Returns: undefined;
      };
      set_stock_threshold: {
        Args: { p_branch_id: string | null; p_product_id: string; p_min_quantity: number };
        Returns: undefined;
      };
      get_stock_levels: {
        Args: { p_branch_id?: string | null };
        Returns: StockLevelRecord[];
      };
      save_supplier: {
        Args: {
          p_id: string | null;
          p_name: string;
          p_contact_person: string;
          p_phone: string;
          p_email: string;
          p_address: string;
          p_payment_terms: string;
        };
        Returns: string;
      };
      record_purchase: {
        Args: {
          p_supplier_id: string;
          p_product_id: string;
          p_branch_id: string | null;
          p_quantity: number;
          p_unit_cost: number;
          p_reference: string;
          p_client_transaction_id: string;
        };
        Returns: string;
      };
      record_debt_repayment: {
        Args: {
          p_customer_id: string;
          p_branch_id: string | null;
          p_amount: number;
          p_method: SettlementMethod;
          p_client_transaction_id: string;
        };
        Returns: string;
      };
      record_scoped_debt_repayment: {
        Args: {
          p_customer_id: string;
          p_branch_id: string | null;
          p_amount: number;
          p_method: SettlementMethod;
          p_client_transaction_id: string;
          p_debt_branch_id: string | null;
        };
        Returns: string;
      };
      update_my_profile: {
        Args: { p_full_name: string; p_username: string; p_phone?: string | null };
        Returns: undefined;
      };
      add_customer_debt: {
        Args: {
          p_customer_id: string;
          p_branch_id: string;
          p_amount: number;
          p_due_date?: string | null;
          p_note?: string | null;
          p_client_transaction_id: string;
        };
        Returns: string;
      };
      get_cross_branch_stock: {
        Args: { p_search?: string };
        Returns: CrossBranchStockRecord[];
      };
      record_daily_expense: {
        Args: {
          p_branch_id: string | null;
          p_category_id: string;
          p_expense_date: string;
          p_description: string;
          p_amount: number;
          p_payment_method: DailyExpenseRecord["payment_method"];
          p_paid_to?: string | null;
          p_receipt_url?: string | null;
          p_notes?: string | null;
          p_client_transaction_id: string;
        };
        Returns: string;
      };
      approve_daily_expense: {
        Args: { p_expense_id: string; p_decision: "approved" | "rejected"; p_reason?: string | null };
        Returns: undefined;
      };
      reverse_daily_expense: {
        Args: { p_expense_id: string; p_reason: string };
        Returns: undefined;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}
