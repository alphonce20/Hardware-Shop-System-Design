import { useEffect, useRef, useState } from "react";
import { ArrowRight, Boxes, Building2, Check, Plus, Search, ShoppingCart, X } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SellableProduct, SettlementMethod } from "../../lib/database.types";
import { formatTzs } from "../../lib/money";
import { calculateSaleTotal, centsToNumber, validateSettlements, type SettlementInput } from "../../lib/sale-calculations";
import { supabase } from "../../lib/supabase";
import { EmptyState, PageIntro, QueryError, publicError } from "../shared";
import { useWorkspace } from "../workspace-context";

export function PosPage() {
  const { profile, selectedBranchId } = useWorkspace();
  const queryClient = useQueryClient();
  const branchId = profile.role === "owner" ? selectedBranchId : profile.branch_id;
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<Array<{ product: SellableProduct; quantity: string }>>([]);
  const [customerId, setCustomerId] = useState("");
  const [settlementInputs, setSettlementInputs] = useState<SettlementInput[]>([{ id: crypto.randomUUID(), method: "cash", amount: "" }]);
  const [dueDate, setDueDate] = useState("");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [online, setOnline] = useState(navigator.onLine);
  const transactionId = useRef(crypto.randomUUID());
  const previousBranchId = useRef(branchId);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  useEffect(() => {
    if (previousBranchId.current === branchId) return;
    previousBranchId.current = branchId;
    setCart([]);
    setCustomerId("");
    setSettlementInputs([{ id: crypto.randomUUID(), method: "cash", amount: "" }]);
    setDueDate("");
    setStatusMessage("Branch changed. Start a new cart using that branch's prices and stock.");
    transactionId.current = crypto.randomUUID();
  }, [branchId]);
  const productsQuery = useQuery({
    queryKey: ["sellable-products", branchId, search, "retail"],
    enabled: Boolean(branchId),
    queryFn: async () => {
      if (!supabase || !branchId) return [];
      const { data, error } = await supabase.rpc("get_sellable_products", {
        p_search: search.trim(),
        p_branch_id: branchId,
        p_price_type: "retail",
      });
      if (error) throw error;
      return data as SellableProduct[];
    },
  });
  const customersQuery = useQuery({
    queryKey: ["customer-options"],
    queryFn: async () => {
      if (!supabase) return [];
      const { data, error } = await supabase.from("customers").select("id, full_name").eq("is_active", true).order("full_name").limit(250);
      if (error) throw error;
      return data;
    },
  });
  const saleMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !branchId) throw new Error("Select an active branch.");
      const total = calculateSaleTotal(cart.map((item) => ({ quantity: item.quantity, price: item.product.retail_price })));
      if (total === null || total <= 0n) throw new Error("Enter valid quantities for all items.");
      const result = validateSettlements(settlementInputs, total);
      if (!result) throw new Error("Enter valid external collection amounts that do not exceed the sale total.");
      const credit = total - result.collected;
      if (credit > 0n && !customerId) throw new Error("Select a registered customer before recording credit.");
      const { data, error } = await supabase.rpc("create_sale", {
        p_branch_id: branchId,
        p_customer_id: customerId || null,
        p_items: cart.map((item) => ({ product_id: item.product.product_id, unit_id: item.product.unit_id, quantity: item.quantity })),
        p_settlements: result.settlements,
        p_client_transaction_id: transactionId.current,
        p_due_date: credit > 0n && dueDate ? dueDate : null,
      });
      if (error) throw error;
      if (!data[0]) throw new Error("The server did not confirm the sale. Check sales history before retrying.");
      return data[0];
    },
    onSuccess: async (sale) => {
      setStatusMessage(`Sale ${sale.receipt_number} recorded. Collected externally: ${formatTzs(sale.amount_collected)}${Number(sale.credit_amount) > 0 ? ` · Madeni: ${formatTzs(sale.credit_amount)}` : ""}.`);
      setCart([]);
      setCustomerId("");
      setSettlementInputs([{ id: crypto.randomUUID(), method: "cash", amount: "" }]);
      setDueDate("");
      transactionId.current = crypto.randomUUID();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
        queryClient.invalidateQueries({ queryKey: ["sales"] }),
        queryClient.invalidateQueries({ queryKey: ["cross-branch-stock"] }),
        queryClient.invalidateQueries({ queryKey: ["sellable-products"] }),
        queryClient.invalidateQueries({ queryKey: ["customer-debts"] }),
      ]);
    },
  });
  const total = calculateSaleTotal(cart.map((item) => ({ quantity: item.quantity, price: item.product.retail_price })));
  const settlementResult = total === null ? null : validateSettlements(settlementInputs, total);
  const collected = settlementResult?.collected ?? null;
  const credit = total !== null && collected !== null ? total - collected : null;

  function addProduct(product: SellableProduct) {
    setStatusMessage(null);
    setCart((items) => {
      const existing = items.find((item) => item.product.product_id === product.product_id && item.product.unit_id === product.unit_id);
      if (existing) return items.map((item) => item === existing ? { ...item, quantity: String(Number(item.quantity) + 1) } : item);
      return [...items, { product, quantity: "1" }];
    });
  }

  return (
    <>
      <PageIntro eyebrow="POINT OF SALE" title="Record a sale" description="Verify items and amounts before saving. Collections are recorded only after money is received outside this system."
        actions={<span className="offline-label"><span /> {online ? "Network available" : "Offline · sales unavailable"}</span>} />
      {profile.role === "owner" && !selectedBranchId && <div className="notice notice--info"><Building2 size={17} />Select a branch in the header to record a sale.</div>}
      {statusMessage && <div className="notice notice--success" role="status"><Check size={17} />{statusMessage}</div>}
      {productsQuery.isError && <QueryError />}
      <div className="pos-layout">
        <section className="surface-card pos-catalog">
          <div className="pos-toolbar">
            <label className="search-field"><Search size={18} /><input placeholder="Search product name or SKU…" value={search} onChange={(event) => setSearch(event.target.value)} /><kbd>Search</kbd></label>
            <span className="offline-label">Retail prices</span>
          </div>
          {productsQuery.isPending && branchId ? <div className="skeleton product-skeleton" /> : productsQuery.data?.length ? (
            <div className="product-grid">
              {productsQuery.data.map((product) => {
                const price = product.retail_price;
                return (
                  <button className="product-option" key={`${product.product_id}-${product.unit_id}`} disabled={!price || Number(product.available_quantity) <= 0} onClick={() => addProduct(product)}>
                    <span className="product-option-icon"><Boxes size={19} /></span>
                    <span className="product-option-info"><strong>{product.name}</strong><small>{product.sku} · {product.available_quantity} {product.unit_name} available</small></span>
                    <b>{price ? formatTzs(price) : "Price not set"}</b><Plus size={17} />
                  </button>
                );
              })}
            </div>
          ) : (
            <EmptyState icon={Boxes} title={branchId ? "No products found" : "Choose a branch first"} detail={branchId ? "Add products and prices in Products & prices, or adjust your search." : "Select a branch to load its selling prices and stock."} />
          )}
        </section>

        <aside className="surface-card cart-panel">
          <div className="cart-heading"><div><h2>Current sale</h2><p>{cart.length} {cart.length === 1 ? "item" : "items"}</p></div><ShoppingCart size={20} /></div>
          <div className="cart-items">
            {cart.length ? cart.map((item) => {
              const unitPrice = item.product.retail_price;
              const lineTotal = calculateSaleTotal([{ quantity: item.quantity, price: unitPrice }]);
              return (
                <div className="cart-line" key={`${item.product.product_id}-${item.product.unit_id}`}>
                  <div><strong>{item.product.name}</strong><small>{formatTzs(unitPrice)} / {item.product.unit_name}</small></div>
                  <input aria-label={`${item.product.name} quantity`} inputMode="decimal" value={item.quantity} onChange={(event) => setCart((items) => items.map((current) => current.product.product_id === item.product.product_id && current.product.unit_id === item.product.unit_id ? { ...current, quantity: event.target.value } : current))} />
                  <b>{lineTotal === null ? "—" : formatTzs(centsToNumber(lineTotal))}</b>
                  <button className="icon-button" aria-label={`Remove ${item.product.name}`} onClick={() => setCart((items) => items.filter((current) => current.product.product_id !== item.product.product_id || current.product.unit_id !== item.product.unit_id))}><X size={16} /></button>
                </div>
              );
            }) : <div className="cart-empty"><ShoppingCart size={22} /><span>Add products to start a sale.</span></div>}
          </div>
          <div className="cart-fields">
            <label className="field"><span>Customer {credit !== null && credit > 0n ? "(required for Madeni)" : "(optional)"}</span>
              <select value={customerId} onChange={(event) => setCustomerId(event.target.value)}>
                <option value="">Walk-in customer</option>
                {(customersQuery.data ?? []).map((customer) => <option value={customer.id} key={customer.id}>{customer.full_name}</option>)}
              </select>
            </label>
            <div className="field"><span>External collections</span>
              {settlementInputs.map((entry, index) => (
                <div className="settlement-row" key={entry.id}>
                  <select value={entry.method} onChange={(event) => setSettlementInputs((items) => items.map((item) => item.id === entry.id ? { ...item, method: event.target.value as SettlementMethod } : item))} aria-label={`Settlement ${index + 1} method`}>
                    <option value="cash">Cash</option><option value="mpesa">M-Pesa</option><option value="mixx_by_yas">Mixx by Yas</option><option value="airtel_money">Airtel Money</option><option value="halopesa">HaloPesa</option><option value="bank_transfer">Bank transfer</option><option value="other">Other</option>
                  </select>
                  <input inputMode="decimal" placeholder="Amount received" aria-label={`Settlement ${index + 1} amount`} value={entry.amount} onChange={(event) => setSettlementInputs((items) => items.map((item) => item.id === entry.id ? { ...item, amount: event.target.value } : item))} />
                  {settlementInputs.length > 1 && <button className="icon-button" aria-label={`Remove settlement ${index + 1}`} onClick={() => setSettlementInputs((items) => items.filter((item) => item.id !== entry.id))}><X size={16} /></button>}
                </div>
              ))}
              <button type="button" className="button" onClick={() => setSettlementInputs((items) => [...items, { id: crypto.randomUUID(), method: "cash", amount: "" }])}><Plus size={15} /> Add collection</button>
            </div>
            {credit !== null && credit > 0n && <label className="field"><span>Madeni due date (optional)</span><input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} /></label>}
          </div>
          <div className="cart-totals">
            <div><span>Sale total</span><b>{total === null ? "—" : formatTzs(centsToNumber(total))}</b></div>
            <div><span>Recorded external collection</span><b>{collected === null ? "—" : formatTzs(centsToNumber(collected))}</b></div>
            <div className="credit-total"><span>Customer Madeni</span><b>{credit === null ? "—" : formatTzs(centsToNumber(credit))}</b></div>
          </div>
          {saleMutation.isError && <p className="form-error" role="alert">{publicError(saleMutation.error, "The sale could not be confirmed. Check sales history before retrying, especially after a connection failure.")}</p>}
          <p className="external-payment-note">No money is moved or collected by this app.</p>
          <button className="button button--primary button--wide" disabled={!cart.length || saleMutation.isPending || !branchId || !online} onClick={() => saleMutation.mutate()}>
            {saleMutation.isPending ? "Saving sale…" : "Complete sale"} <ArrowRight size={17} />
          </button>
        </aside>
      </div>
    </>
  );
}
