import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArrowDown, ArrowUp, Boxes, PackagePlus, Plus, RotateCcw, Tag, Trash2, X } from "lucide-react";
import type { ProductCatalogRow } from "../../lib/database.types";
import { formatTzs } from "../../lib/money";
import { supabase } from "../../lib/supabase";
import { EmptyState, PageIntro, QueryError, publicError } from "../shared";
import { STOCK_LEVELS_KEY } from "../stock-levels";
import { useWorkspace } from "../workspace-context";

type ProductAction = { kind: "price" | "stock" | "delete"; product: ProductCatalogRow };

export function ProductsPage() {
  const { profile, branches, selectedBranchId } = useWorkspace();
  const queryClient = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [sku, setSku] = useState("");
  const [unitName, setUnitName] = useState("Piece");
  const [unitAbbreviation, setUnitAbbreviation] = useState("pc");
  const [retailPrice, setRetailPrice] = useState("");
  const [wholesalePrice, setWholesalePrice] = useState("");
  const [unitCost, setUnitCost] = useState("");
  const [initialQuantity, setInitialQuantity] = useState("0");
  const [minStock, setMinStock] = useState("5");
  const isOwner = profile.role === "owner";
  const [initialBranchId, setInitialBranchId] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [action, setAction] = useState<ProductAction | null>(null);
  const [newRetail, setNewRetail] = useState("");
  const [newWholesale, setNewWholesale] = useState("");
  const [newQuantity, setNewQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [actionBranchId, setActionBranchId] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const stockBranchId = isOwner ? selectedBranchId ?? null : profile.branch_id;
  const productsQuery = useQuery({
    queryKey: ["products", stockBranchId],
    queryFn: async () => {
      if (!supabase) return [];
      const { data, error } = await supabase.rpc("get_product_catalog", { p_branch_id: stockBranchId });
      if (error) throw error;
      return data as ProductCatalogRow[];
    },
  });
  const refresh = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ["products"] }),
    queryClient.invalidateQueries({ queryKey: ["cross-branch-stock"] }),
    queryClient.invalidateQueries({ queryKey: ["sellable-products"] }),
    queryClient.invalidateQueries({ queryKey: STOCK_LEVELS_KEY }),
  ]);
  const closeAction = () => { setAction(null); setActionError(null); };
  const openAction = (kind: ProductAction["kind"], product: ProductCatalogRow) => {
    setAction({ kind, product });
    setNewRetail(product.retail_price ?? "");
    setNewWholesale(product.wholesale_price ?? "");
    setNewQuantity(String(Number(product.quantity)));
    setReason("");
    setActionBranchId(stockBranchId ?? branches[0]?.id ?? "");
    setActionError(null);
  };
  const actionMutation = useMutation({
    mutationFn: async (current: ProductAction) => {
      if (!supabase) throw new Error("Backend unavailable");
      const id = current.product.product_id;
      if (current.kind === "price") {
        const { error } = await supabase.rpc("update_product_price", { p_product_id: id, p_retail_price: Number(newRetail), p_wholesale_price: Number(newWholesale) });
        if (error) throw error;
        return "Price updated.";
      }
      if (current.kind === "stock") {
        const { error } = await supabase.rpc("adjust_stock", {
          p_branch_id: isOwner ? actionBranchId : profile.branch_id,
          p_product_id: id,
          p_new_quantity: Number(newQuantity),
          p_reason: reason,
          p_client_transaction_id: crypto.randomUUID(),
        });
        if (error) throw error;
        return "Stock updated.";
      }
      const { data, error } = await supabase.rpc("delete_product", { p_product_id: id });
      if (error) throw error;
      return data === "deleted" ? "Product deleted." : "Product has sales or purchase history, so it was archived instead of deleted.";
    },
    onSuccess: async (message) => { closeAction(); setNotice(message); await refresh(); },
    onError: (error) => setActionError(publicError(error, "The change could not be saved. Try again.")),
  });
  const restoreMutation = useMutation({
    mutationFn: async (productId: string) => {
      if (!supabase) throw new Error("Backend unavailable");
      const { error } = await supabase.rpc("restore_product", { p_product_id: productId });
      if (error) throw error;
    },
    onSuccess: async () => { setNotice("Product restored."); await refresh(); },
    onError: (error) => setNotice(publicError(error, "The product could not be restored.")),
  });
  const createMutation = useMutation({
    mutationFn: async () => {
      if (!supabase) throw new Error("Backend unavailable");
      const selectedBranch = isOwner ? initialBranchId || selectedBranchId || branches[0]?.id : profile.branch_id;
      if (!selectedBranch) throw new Error("Choose the branch where opening stock should be recorded.");
      const { error } = await supabase.rpc("create_product", {
        p_branch_id: selectedBranch,
        p_name: name.trim(),
        p_sku: sku.trim(),
        p_unit_name: unitName.trim(),
        p_unit_abbreviation: unitAbbreviation.trim(),
        p_retail_price: Number(retailPrice),
        p_wholesale_price: Number(wholesalePrice),
        p_initial_quantity: Number(initialQuantity),
        p_min_stock: Number(minStock),
        ...(isOwner ? { p_unit_cost: Number(unitCost) } : {}),
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setName(""); setSku(""); setRetailPrice(""); setWholesalePrice(""); setUnitCost(""); setInitialQuantity("0"); setMinStock("5");
      setShowForm(false); setFormError(null);
      await refresh();
    },
    onError: (error) => setFormError(publicError(error, "Product could not be saved. Check the SKU, prices and opening quantity.")),
  });

  return (
    <>
      <PageIntro eyebrow="MASTER CATALOG" title="Products & prices" description="One shared catalog with branch selling prices. Purchase cost is only visible to the Owner."
              actions={<button className="button button--primary" onClick={() => setShowForm((open) => !open)}><Plus size={17} /> Add product</button>} />
            {showForm && (
        <form className="surface-card product-form" onSubmit={(event) => { event.preventDefault(); setFormError(null); createMutation.mutate(); }}>
          <div className="surface-heading"><div><h2>New catalog item</h2><p>Opening quantity is recorded as an auditable stock movement.</p></div><button type="button" className="icon-button" onClick={() => setShowForm(false)} aria-label="Close"><X size={17} /></button></div>
          <div className="form-grid form-grid--three">
            <label className="field"><span>Product name</span><input required value={name} onChange={(event) => setName(event.target.value)} /></label>
            <label className="field"><span>SKU / item code</span><input required value={sku} onChange={(event) => setSku(event.target.value)} /></label>
            <label className="field"><span>Base unit name</span><input required value={unitName} onChange={(event) => setUnitName(event.target.value)} /></label>
            <label className="field"><span>Unit abbreviation</span><input required value={unitAbbreviation} onChange={(event) => setUnitAbbreviation(event.target.value)} /></label>
            <label className="field"><span>Retail price (TZS)</span><input required min="0.01" step="0.01" type="number" value={retailPrice} onChange={(event) => setRetailPrice(event.target.value)} /></label>
            <label className="field"><span>Wholesale price (TZS)</span><input required min="0.01" step="0.01" type="number" value={wholesalePrice} onChange={(event) => setWholesalePrice(event.target.value)} /></label>
            {isOwner && <label className="field"><span>Purchase cost / unit (Owner only)</span><input required min="0" step="0.01" type="number" value={unitCost} onChange={(event) => setUnitCost(event.target.value)} /></label>}
            <label className="field"><span>Opening quantity</span><input required min="0" step="0.001" type="number" value={initialQuantity} onChange={(event) => setInitialQuantity(event.target.value)} /></label>
            <label className="field"><span>Stock-out alert limit</span><input required min="0" step="0.001" type="number" value={minStock} onChange={(event) => setMinStock(event.target.value)} /></label>
            {isOwner && <label className="field"><span>Opening stock branch</span><select value={initialBranchId || selectedBranchId || branches[0]?.id || ""} onChange={(event) => setInitialBranchId(event.target.value)} required>
              {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </select></label>}
          </div>
          {formError && <p className="form-error" role="alert">{formError}</p>}
          <button className="button button--primary" disabled={createMutation.isPending}>{createMutation.isPending ? "Saving…" : "Save product"}</button>
        </form>
      )}
      {notice && <p className="form-success" role="status">{notice}</p>}
      {productsQuery.isError && <QueryError />}
      {action && <div className="modal-backdrop" role="presentation" onClick={closeAction}>
        <form className="dialog-card" role="dialog" aria-modal="true" aria-labelledby="product-dialog-title" onClick={(event) => event.stopPropagation()}
          onSubmit={(event) => { event.preventDefault(); setActionError(null); actionMutation.mutate(action); }}>
          <button type="button" className="dialog-close icon-button" onClick={closeAction} aria-label="Close"><X size={17} /></button>
          {action.kind === "price" && <>
            <span className="dialog-icon"><Tag size={21} /></span><h2 id="product-dialog-title">Update price</h2>
            <p>{action.product.name} · Current retail {formatTzs(Number(action.product.retail_price ?? 0))}. The new price applies to every branch and the old price is kept in history.</p>
            <label className="field"><span>New retail price (TZS)</span><input autoFocus required type="number" min="0.01" step="0.01" value={newRetail} onChange={(event) => setNewRetail(event.target.value)} /></label>
            <label className="field"><span>New wholesale price (TZS)</span><input required type="number" min="0.01" step="0.01" value={newWholesale} onChange={(event) => setNewWholesale(event.target.value)} /></label>
          </>}
          {action.kind === "stock" && <>
            <span className="dialog-icon"><Boxes size={21} /></span><h2 id="product-dialog-title">Update stock</h2>
            <p>{action.product.name} · Set the counted quantity. The difference is recorded as an auditable stock movement.</p>
            {isOwner && <label className="field"><span>Branch</span><select value={actionBranchId} onChange={(event) => setActionBranchId(event.target.value)} required>
              {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </select></label>}
            <label className="field"><span>New quantity on hand ({action.product.unit_abbreviation})</span><input autoFocus required type="number" min="0" step="0.001" value={newQuantity} onChange={(event) => setNewQuantity(event.target.value)} /></label>
            <label className="field"><span>Reason</span><input required minLength={3} placeholder="e.g. Stock count, damaged goods" value={reason} onChange={(event) => setReason(event.target.value)} /></label>
          </>}
          {action.kind === "delete" && <>
            <span className="dialog-icon"><Trash2 size={21} /></span><h2 id="product-dialog-title">Delete product</h2>
            <p>{action.product.has_history
              ? `${action.product.name} has sales or purchase history. It will be archived: hidden from sales and alerts, with its records kept. You can restore it later.`
              : `${action.product.name} has no history and will be permanently deleted.`}</p>
          </>}
          {actionError && <p className="form-error" role="alert">{actionError}</p>}
          <button className={`button button--primary button--wide`} disabled={actionMutation.isPending}>
            {actionMutation.isPending ? "Saving…" : action.kind === "delete" ? (action.product.has_history ? "Archive product" : "Delete product") : "Save changes"}
          </button>
        </form>
      </div>}
      <section className="surface-card table-card">
        <div className="surface-heading"><div><h2>Shared product catalog</h2><p>{isOwner && !stockBranchId ? "Stock shows the total across all locations." : "Stock shows the selected branch."}</p></div><span className="record-count">{productsQuery.data?.length ?? 0} products</span></div>
        {productsQuery.isPending ? <div className="skeleton table-skeleton" /> : productsQuery.data?.length ? (
          <div className="table-scroll"><table><thead><tr><th>Product</th><th>SKU</th><th>Retail price</th><th>Wholesale</th>{isOwner && <th>Cost</th>}<th>Stock</th><th>Status</th><th>Actions</th></tr></thead><tbody>
            {productsQuery.data.map((product) => {
              const retail = Number(product.retail_price ?? 0);
              const previous = product.previous_retail_price == null ? null : Number(product.previous_retail_price);
              return <tr key={product.product_id}>
                <td><strong>{product.name}</strong></td><td>{product.sku}</td>
                <td>{formatTzs(retail)}{previous !== null && previous !== retail && <small className={`price-change ${retail > previous ? "price-change--up" : "price-change--down"}`}>{retail > previous ? <ArrowUp size={11} /> : <ArrowDown size={11} />} was {formatTzs(previous)}</small>}</td>
                <td>{formatTzs(Number(product.wholesale_price ?? 0))}</td>
                {isOwner && <td>{formatTzs(Number(product.unit_cost ?? 0))}</td>}
                <td>{Number(product.quantity)} {product.unit_abbreviation}</td>
                <td><span className={`table-status ${product.is_active ? "completed" : "reversed"}`}>{product.is_active ? "Active" : "Archived"}</span></td>
                <td><div className="row-actions">
                  {product.is_active && isOwner && <button className="table-link" onClick={() => openAction("price", product)}><Tag size={13} /> Price</button>}
                  {product.is_active && <button className="table-link" onClick={() => openAction("stock", product)}><Boxes size={13} /> Stock</button>}
                  {isOwner && product.is_active && <button className="table-link table-link--danger" onClick={() => openAction("delete", product)}>{product.has_history ? <Archive size={13} /> : <Trash2 size={13} />} Delete</button>}
                  {isOwner && !product.is_active && <button className="table-link" disabled={restoreMutation.isPending} onClick={() => restoreMutation.mutate(product.product_id)}><RotateCcw size={13} /> Restore</button>}
                </div></td>
              </tr>;
            })}
          </tbody></table></div>
        ) : <EmptyState icon={PackagePlus} title="Catalog is empty" detail={profile.role === "owner" ? "Add the first product to configure its prices and opening stock." : "Ask the Owner to add products and prices."} />}
      </section>
    </>
  );
}
