import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Truck } from "lucide-react";
import type { ProductRecord, SupplierPurchaseRecord, SupplierRecord } from "../../lib/database.types";
import { supabase } from "../../lib/supabase";
import { STOCK_LEVELS_KEY } from "../stock-levels";
import { EmptyState, PageIntro, QueryError, publicError } from "../shared";
import { useWorkspace } from "../workspace-context";

const WAREHOUSE = "warehouse";

export function SuppliersPage() {
  const { branches } = useWorkspace();
  const queryClient = useQueryClient();
  const [supplier, setSupplier] = useState({ name: "", contact_person: "", phone: "", email: "", address: "", payment_terms: "" });
  const [purchase, setPurchase] = useState({ supplier_id: "", product_id: "", destination: WAREHOUSE, quantity: "", unit_cost: "", reference: "" });
  const [supplierError, setSupplierError] = useState<string | null>(null);
  const [purchaseError, setPurchaseError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const suppliersQuery = useQuery({
    queryKey: ["suppliers"],
    queryFn: async () => {
      if (!supabase) return [];
      const { data, error } = await supabase.from("suppliers").select("*").order("name");
      if (error) throw error;
      return data as SupplierRecord[];
    },
  });
  const productsQuery = useQuery({
    queryKey: ["products"],
    queryFn: async () => {
      if (!supabase) return [];
      const { data, error } = await supabase.from("products").select("id, organization_id, name, sku, description, allows_fractional_quantity, reorder_level, is_active, created_by, created_at, updated_at").order("name");
      if (error) throw error;
      return data as ProductRecord[];
    },
  });
  const purchasesQuery = useQuery({
    queryKey: ["supplier-purchases"],
    queryFn: async () => {
      if (!supabase) return [];
      const { data, error } = await supabase.from("supplier_purchases").select("*").order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      return data as SupplierPurchaseRecord[];
    },
  });

  const saveSupplier = useMutation({
    mutationFn: async () => {
      if (!supabase) throw new Error("Backend unavailable");
      const { error } = await supabase.rpc("save_supplier", {
        p_id: null,
        p_name: supplier.name.trim(),
        p_contact_person: supplier.contact_person.trim(),
        p_phone: supplier.phone.trim(),
        p_email: supplier.email.trim(),
        p_address: supplier.address.trim(),
        p_payment_terms: supplier.payment_terms.trim(),
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setSupplier({ name: "", contact_person: "", phone: "", email: "", address: "", payment_terms: "" });
      setSupplierError(null);
      setNotice("Supplier saved.");
      await queryClient.invalidateQueries({ queryKey: ["suppliers"] });
    },
    onError: (error) => setSupplierError(publicError(error, "The supplier could not be saved.")),
  });

  const recordPurchase = useMutation({
    mutationFn: async () => {
      if (!supabase) throw new Error("Backend unavailable");
      const { error } = await supabase.rpc("record_purchase", {
        p_supplier_id: purchase.supplier_id,
        p_product_id: purchase.product_id,
        p_branch_id: purchase.destination === WAREHOUSE ? null : purchase.destination,
        p_quantity: Number(purchase.quantity),
        p_unit_cost: Number(purchase.unit_cost),
        p_reference: purchase.reference.trim(),
        p_client_transaction_id: crypto.randomUUID(),
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setPurchase((current) => ({ ...current, quantity: "", unit_cost: "", reference: "" }));
      setPurchaseError(null);
      setNotice("Goods received. Stock and average cost were updated.");
      await Promise.all(["supplier-purchases", "products", "cross-branch-stock", "sellable-products", "dashboard"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
      await queryClient.invalidateQueries({ queryKey: STOCK_LEVELS_KEY });
    },
    onError: (error) => setPurchaseError(publicError(error, "The purchase could not be recorded.")),
  });

  const suppliers = suppliersQuery.data ?? [];
  const supplierName = (id: string) => suppliers.find((item) => item.id === id)?.name ?? "—";
  const productName = (id: string) => productsQuery.data?.find((item) => item.id === id)?.name ?? "—";
  const locationName = (id: string) => branches.find((branch) => branch.id === id)?.name ?? "Warehouse";
  const purchaseTotals = new Map<string, number>();
  for (const row of purchasesQuery.data ?? []) purchaseTotals.set(row.supplier_id, (purchaseTotals.get(row.supplier_id) ?? 0) + Number(row.total_cost));

  return (
    <>
      <PageIntro eyebrow="SUPPLIERS" title="Suppliers & purchases" description="Record who goods are imported from and what they cost. Average cost feeds the profit calculation." />
      {notice && <p className="notice notice--success" role="status">{notice}</p>}
      <div className="form-grid">
        <form className="surface-card" onSubmit={(event) => { event.preventDefault(); setNotice(null); saveSupplier.mutate(); }}>
          <div className="surface-heading"><div><h2>Add supplier</h2><p>Name and contact details.</p></div></div>
          <div className="form-grid">
            <label className="field"><span>Supplier name</span><input required value={supplier.name} onChange={(event) => setSupplier({ ...supplier, name: event.target.value })} /></label>
            <label className="field"><span>Contact person</span><input value={supplier.contact_person} onChange={(event) => setSupplier({ ...supplier, contact_person: event.target.value })} /></label>
            <label className="field"><span>Phone</span><input required inputMode="tel" value={supplier.phone} onChange={(event) => setSupplier({ ...supplier, phone: event.target.value })} /></label>
            <label className="field"><span>Email</span><input type="email" value={supplier.email} onChange={(event) => setSupplier({ ...supplier, email: event.target.value })} /></label>
            <label className="field"><span>Address</span><input value={supplier.address} onChange={(event) => setSupplier({ ...supplier, address: event.target.value })} /></label>
            <label className="field"><span>Payment terms</span><input value={supplier.payment_terms} onChange={(event) => setSupplier({ ...supplier, payment_terms: event.target.value })} /></label>
          </div>
          {supplierError && <p className="form-error" role="alert">{supplierError}</p>}
          <button className="button button--primary" disabled={saveSupplier.isPending}>{saveSupplier.isPending ? "Saving…" : "Save supplier"}</button>
        </form>

        <form className="surface-card" onSubmit={(event) => { event.preventDefault(); setNotice(null); recordPurchase.mutate(); }}>
          <div className="surface-heading"><div><h2>Record goods received</h2><p>Adds stock and updates the average cost.</p></div></div>
          <div className="form-grid">
            <label className="field"><span>Supplier</span><select required value={purchase.supplier_id} onChange={(event) => setPurchase({ ...purchase, supplier_id: event.target.value })}>
              <option value="">Select…</option>{suppliers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select></label>
            <label className="field"><span>Product</span><select required value={purchase.product_id} onChange={(event) => setPurchase({ ...purchase, product_id: event.target.value })}>
              <option value="">Select…</option>{(productsQuery.data ?? []).map((item) => <option key={item.id} value={item.id}>{item.name} ({item.sku})</option>)}
            </select></label>
            <label className="field"><span>Received at</span><select value={purchase.destination} onChange={(event) => setPurchase({ ...purchase, destination: event.target.value })}>
              <option value={WAREHOUSE}>Warehouse</option>{branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </select></label>
            <label className="field"><span>Quantity</span><input required min="0.001" step="0.001" type="number" value={purchase.quantity} onChange={(event) => setPurchase({ ...purchase, quantity: event.target.value })} /></label>
            <label className="field"><span>Cost per unit (TZS)</span><input required min="0" step="0.01" type="number" value={purchase.unit_cost} onChange={(event) => setPurchase({ ...purchase, unit_cost: event.target.value })} /></label>
            <label className="field"><span>Invoice / reference</span><input value={purchase.reference} onChange={(event) => setPurchase({ ...purchase, reference: event.target.value })} /></label>
          </div>
          {purchaseError && <p className="form-error" role="alert">{purchaseError}</p>}
          <button className="button button--primary" disabled={recordPurchase.isPending}>{recordPurchase.isPending ? "Recording…" : "Record purchase"}</button>
        </form>
      </div>

      {(suppliersQuery.isError || purchasesQuery.isError) && <QueryError />}
      <section className="surface-card table-card">
        <div className="surface-heading"><div><h2>Supplier directory</h2></div><span className="record-count">{suppliers.length} suppliers</span></div>
        {suppliers.length ? (
          <div className="table-scroll"><table><thead><tr><th>Supplier</th><th>Contact</th><th>Phone</th><th>Email</th><th>Total purchased (TZS)</th></tr></thead><tbody>
            {suppliers.map((item) => <tr key={item.id}><td><strong>{item.name}</strong></td><td>{item.contact_person ?? "—"}</td><td>{item.phone}</td><td>{item.email ?? "—"}</td><td>{(purchaseTotals.get(item.id) ?? 0).toLocaleString()}</td></tr>)}
          </tbody></table></div>
        ) : <EmptyState icon={Truck} title="No suppliers yet" detail="Add your first supplier above." />}
      </section>
      <section className="surface-card table-card">
        <div className="surface-heading"><div><h2>Purchase history</h2></div><span className="record-count">{purchasesQuery.data?.length ?? 0} records</span></div>
        {purchasesQuery.data?.length ? (
          <div className="table-scroll"><table><thead><tr><th>Date</th><th>Supplier</th><th>Product</th><th>Received at</th><th>Qty</th><th>Unit cost</th><th>Total</th><th>Ref</th></tr></thead><tbody>
            {purchasesQuery.data.map((row) => <tr key={row.id}><td>{new Date(row.created_at).toLocaleDateString()}</td><td>{supplierName(row.supplier_id)}</td><td>{productName(row.product_id)}</td><td>{locationName(row.location_id)}</td><td>{row.quantity}</td><td>{Number(row.unit_cost).toLocaleString()}</td><td>{Number(row.total_cost).toLocaleString()}</td><td>{row.reference ?? "—"}</td></tr>)}
          </tbody></table></div>
        ) : <EmptyState icon={Truck} title="No purchases recorded" detail="Record goods received to track cost and profit." />}
      </section>
    </>
  );
}
