import { Boxes, X } from "lucide-react";

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`brand-lockup ${compact ? "brand-lockup--compact" : ""}`}>
      <span className="brand-symbol"><i /><i /><i /></span>
      <span><strong>Hardware POS</strong><small>Business control</small></span>
    </div>
  );
}


export function LoadingScreen({ message = "Checking secure access…" }: { message?: string }) {
  return <main className="loading-screen"><span className="loading-spinner" />{message}</main>;
}


export function PageIntro({ eyebrow, title, description, actions }: { eyebrow?: string; title: string; description: string; actions?: React.ReactNode }) {
  return (
    <div className="page-intro">
      <div><span className="eyebrow-label">{eyebrow ?? "BUSINESS WORKSPACE"}</span><h1>{title}</h1><p>{description}</p></div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}


export function QueryError({ message = "This information could not be loaded. Check your connection and try again." }: { message?: string }) {
  return <div className="notice notice--error" role="alert"><X size={17} />{message}</div>;
}


export function EmptyState({ icon: Icon, title, detail }: { icon: typeof Boxes; title: string; detail: string }) {
  return <div className="empty-state"><span><Icon size={23} /></span><strong>{title}</strong><p>{detail}</p></div>;
}


export function Metric({ label, value, note, icon: Icon, tone }: { label: string; value: string; note: string; icon: typeof Boxes; tone: string }) {
  return (
    <article className="metric-tile">
      <div className="metric-tile-top"><span className={`metric-icon ${tone}`}><Icon size={19} /></span><span className="metric-period">TODAY</span></div>
      <small>{label}</small><strong>{value}</strong><span className="metric-note">{note}</span>
    </article>
  );
}


export function publicError(error: unknown, fallback: string): string {
  const message = error && typeof error === "object" && "message" in error && typeof error.message === "string" ? error.message : "";
  const messages: Record<string, string> = {
    "Enter valid quantities for all items.": "Enter valid quantities for all items.",
    "Enter valid external collection amounts that do not exceed the sale total.": "Enter valid external collection amounts that do not exceed the sale total.",
    "Select a registered customer before recording credit.": "Select a registered customer before recording credit.",
    "The server did not confirm the sale. Check sales history before retrying.": "The server did not confirm the sale. Check sales history before retrying.",
    branch_already_has_active_operator: "That branch already has an active operator. Deactivate them first.",
    owner_required: "Only the Owner can do this.",
    supplier_not_found: "Supplier not found.",
    invalid_supplier: "Enter the supplier name and phone number.",
    threshold_must_not_be_negative: "The stock-out limit cannot be negative.",
    invalid_product_amount_or_quantity: "Check the prices and quantities entered.",
    product_not_found: "Product not found.",
    reason_required: "Enter a reason for the stock change.",
    authorized_branch_required: "Choose a branch you are allowed to manage.",
    active_profile_required: "Your account is not approved yet.",
    insufficient_stock: "There is not enough available stock to complete this sale.",
    product_or_active_price_not_found: "The product or its active selling price has changed. Refresh the catalog and retry.",
    product_cost_not_configured: "The Owner must configure the product's cost before it can be sold.",
    customer_required_for_credit: "Select a registered customer before recording credit.",
    repayment_exceeds_outstanding_debt: "The repayment is greater than the outstanding customer debt.",
    exactly_three_initial_branches_required: "Set up exactly three initial branches.",
    bootstrap_must_be_performed_by_first_owner: "Only the first Owner account can initialize this workspace.",
    organization_already_configured: "This organization has already been initialized.",
    owner_identity_already_exists: "An active account or invitation already uses this email or username.",
    invalid_owner_invitation: "This Owner invitation is invalid or has expired.",
    valid_email_required: "A valid email address is required.",
    insufficient_warehouse_stock: "There is not enough stock in the central warehouse.",
    valid_full_name_required: "Enter your full name (at least 2 characters).",
    valid_username_required: "Use a username with at least 3 letters or numbers.",
    username_taken: "That username is already in use. Choose another.",
    invalid_phone_number: "Enter a valid phone number.",
    invalid_debt_amount: "Enter an amount greater than zero.",
    customer_not_found: "Customer not found.",
    transfer_not_found: "The transfer could not be found.",
    authorized_location_required: "The central warehouse or destination branch is not configured.",
  };
  const matched = Object.entries(messages).find(([key]) => message.includes(key));
  if (matched) return matched[1];
  if (message.includes("duplicate key")) return "That SKU or phone number is already in use.";
  return fallback;
}
