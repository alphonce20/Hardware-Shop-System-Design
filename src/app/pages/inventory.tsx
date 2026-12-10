import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RotateCcw, Search, Warehouse } from "lucide-react";
import type { CrossBranchStockRecord } from "../../lib/database.types";
import { supabase } from "../../lib/supabase";
import type { StockTransferItemRecord, StockTransferRecord } from "../../lib/database.types";
import { EmptyState, PageIntro, QueryError, publicError } from "../shared";
import { STOCK_LEVELS_KEY } from "../stock-levels";
import { useWorkspace } from "../workspace-context";

export function InventoryPage() {
  const { profile, branches } = useWorkspace();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [destinationBranchId, setDestinationBranchId] = useState("");
  const [transferProductId, setTransferProductId] = useState("");
  const [transferQuantity, setTransferQuantity] = useState("");
  const [transferMessage, setTransferMessage] = useState<string | null>(null);
  const [transferError, setTransferError] = useState<string | null>(null);
  const [branchAllocations, setBranchAllocations] = useState<Record<string, number>>({
    "Branch 1": 300,
    "Branch 2": 250,
    "Branch 3": 200,
  });
  const [dispatched, setDispatched] = useState(true);
  const [received, setReceived] = useState(false);
  const query = useQuery({
    queryKey: ["cross-branch-stock", profile.id, profile.role, profile.branch_id, search],
    queryFn: async () => {
      if (!supabase) return [];
      const { data, error } = await supabase.rpc("get_cross_branch_stock", { p_search: search.trim() });
      if (error) throw error;
      return data as CrossBranchStockRecord[];
    },
  });
  const consolidated = useMemo(() => {
    const products = new Map<string, {
      product_id: string;
      product_name: string;
      sku: string;
      unit_abbreviation: string;
      locations: Record<string, number>;
      last_updated: string;
    }>();
    for (const row of query.data ?? []) {
      const current = products.get(row.product_id) ?? {
        product_id: row.product_id,
        product_name: row.product_name,
        sku: row.sku,
        unit_abbreviation: row.unit_abbreviation,
        locations: {},
        last_updated: row.last_updated,
      };
      current.locations[row.location_name] = Number(row.quantity);
      current.last_updated = row.last_updated > current.last_updated ? row.last_updated : current.last_updated;
      products.set(row.product_id, current);
    }
    return [...products.values()];
  }, [query.data]);
  const locationNames = useMemo(() => {
    const names = new Set<string>();
    for (const row of query.data ?? []) names.add(row.location_name);
    const warehouse = [...names].filter((name) => /warehouse|godown/i.test(name));
    const branches = [...names].filter((name) => !/warehouse|godown/i.test(name)).sort();
    return [...warehouse, ...branches];
  }, [query.data]);
  const initialWarehouse = 1000;
  const allocated = dispatched
    ? Object.values(branchAllocations).reduce((sum, quantity) => sum + quantity, 0)
    : 0;
  const remainingWarehouse = initialWarehouse - allocated;
  const inTransit = dispatched && !received
    ? allocated
    : 0;
  const totalStock = remainingWarehouse + (received ? allocated : 0);
  const transferMutation = useMutation({
    mutationFn: async () => {
      if (!supabase) throw new Error("Backend unavailable");
      if (!destinationBranchId) throw new Error("Select a destination branch.");
      if (!transferProductId) throw new Error("Select a product.");
      const quantity = Number(transferQuantity);
      if (!Number.isFinite(quantity) || quantity <= 0) throw new Error("Enter a valid transfer quantity.");
      const clientTransactionId = crypto.randomUUID();
      const { data: transferId, error: createError } = await supabase.rpc("create_stock_transfer", {
        p_destination_branch_id: destinationBranchId,
        p_items: [{ product_id: transferProductId, quantity }],
        p_notes: "Warehouse distribution",
        p_client_transaction_id: clientTransactionId,
      });
      if (createError) throw createError;
      if (!transferId) throw new Error("The transfer could not be created.");
      const { error: dispatchError } = await supabase.rpc("dispatch_stock_transfer", { p_transfer_id: transferId });
      if (dispatchError) throw dispatchError;
      const branchName = branches.find((branch) => branch.id === destinationBranchId)?.name ?? "the selected branch";
      return `${quantity} units dispatched to ${branchName}. Warehouse stock was reduced and the branch stock increased.`;
    },
    onSuccess: async (message) => {
      setTransferError(null);
      setTransferMessage(message);
      setTransferQuantity("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["cross-branch-stock"] }),
        queryClient.invalidateQueries({ queryKey: ["products"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
        queryClient.invalidateQueries({ queryKey: STOCK_LEVELS_KEY }),
        queryClient.invalidateQueries({ queryKey: ["incoming-transfers"] }),
      ]);
    },
    onError: (error) => setTransferError(publicError(error, "The transfer could not be completed.")),
  });
  const incomingTransfersQuery = useQuery({
    queryKey: ["incoming-transfers", profile.branch_id],
    enabled: profile.role === "branch_operator",
    queryFn: async () => {
      if (!supabase) return [];
      const { data, error } = await supabase
        .from("stock_transfers")
        .select("id, organization_id, source_location_id, destination_location_id, transfer_reference, status, dispatched_at, notes")
        .in("status", ["dispatched", "partially_received"])
        .order("dispatched_at", { ascending: false });
      if (error) throw error;
      return data as StockTransferRecord[];
    },
  });
  const incomingItemsQuery = useQuery({
    queryKey: ["incoming-transfer-items", (incomingTransfersQuery.data ?? []).map((transfer) => transfer.id)],
    enabled: profile.role === "branch_operator" && (incomingTransfersQuery.data?.length ?? 0) > 0,
    queryFn: async () => {
      if (!supabase) return [];
      const transferIds = (incomingTransfersQuery.data ?? []).map((transfer) => transfer.id);
      const { data, error } = await supabase
        .from("stock_transfer_items")
        .select("id, transfer_id, product_id, requested_quantity, dispatched_quantity, received_quantity, damaged_quantity, missing_quantity")
        .in("transfer_id", transferIds);
      if (error) throw error;
      return data as StockTransferItemRecord[];
    },
  });
  const receiveMutation = useMutation({
    mutationFn: async (transfer: StockTransferRecord) => {
      if (!supabase) throw new Error("Backend unavailable");
      const items = (incomingItemsQuery.data ?? [])
        .filter((item) => item.transfer_id === transfer.id)
        .map((item) => ({
          product_id: item.product_id,
          received_quantity: Number(item.dispatched_quantity),
          damaged_quantity: 0,
          missing_quantity: 0,
        }));
      if (!items.length) throw new Error("No transfer items were found.");
      const { error } = await supabase.rpc("receive_stock_transfer", {
        p_transfer_id: transfer.id,
        p_items: items,
        p_notes: "Full quantity confirmed at receiving.",
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setTransferMessage("Receiving confirmed. The goods are now available at this branch.");
      setTransferError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["incoming-transfers"] }),
        queryClient.invalidateQueries({ queryKey: ["incoming-transfer-items"] }),
        queryClient.invalidateQueries({ queryKey: ["cross-branch-stock"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
    },
    onError: (error) => setTransferError(error instanceof Error ? error.message : "Receiving could not be confirmed."),
  });

  return (
    <>
      <PageIntro eyebrow="LOCATION-BASED STOCK" title="Inventory visibility" description="Stock quantities only. Purchase costs and profit data are not included in this view." />
      {query.isError && <QueryError />}
      {profile.role === "owner" && query.data?.length ? (
        <section className="inventory-summary-grid" aria-label="Inventory summary">
          <article className="inventory-summary-card"><small>Warehouse stock value</small><strong>{locationNames.filter((name) => /warehouse|godown/i.test(name)).length ? "Location live" : "Not configured"}</strong><span>Central warehouse</span></article>
          <article className="inventory-summary-card"><small>Branch stock value</small><strong>Live</strong><span>{locationNames.filter((name) => !/warehouse|godown/i.test(name)).length} active locations</span></article>
          <article className="inventory-summary-card"><small>In transit</small><strong>{inTransit}</strong><span>units awaiting confirmation</span></article>
          <article className="inventory-summary-card"><small>Total company stock</small><strong>{consolidated.reduce((sum, product) => sum + Object.values(product.locations).reduce((productSum, quantity) => productSum + quantity, 0), 0)}</strong><span>across all locations</span></article>
        </section>
      ) : null}
      {profile.role === "owner" && (
        <section className="surface-card transfer-card">
          <div className="surface-heading">
            <div><h2>Distribute from central warehouse</h2><p>Dispatch reduces warehouse stock and adds the goods to the selected branch immediately.</p></div>
          </div>
          <form className="distribution-form" onSubmit={(event) => { event.preventDefault(); setTransferError(null); setTransferMessage(null); transferMutation.mutate(); }}>
            <label className="field"><span>Destination branch</span><select required value={destinationBranchId} onChange={(event) => setDestinationBranchId(event.target.value)}><option value="">Select branch…</option>{branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label>
            <label className="field"><span>Product</span><select required value={transferProductId} onChange={(event) => setTransferProductId(event.target.value)}><option value="">Select product…</option>{consolidated.map((product) => <option key={product.product_id} value={product.product_id}>{product.product_name} ({product.sku})</option>)}</select></label>
            <label className="field"><span>Quantity</span><input required min="0.001" step="0.001" type="number" value={transferQuantity} onChange={(event) => setTransferQuantity(event.target.value)} /></label>
            <button className="button button--primary" disabled={transferMutation.isPending}>{transferMutation.isPending ? "Dispatching…" : "Dispatch goods"}</button>
          </form>
          {transferError && <p className="form-error" role="alert">{transferError}</p>}
          {transferMessage && <p className="form-success" role="status">{transferMessage}</p>}
        </section>
      )}
      {profile.role === "branch_operator" && (
        <section className="surface-card transfer-card">
          <div className="surface-heading">
            <div><h2>Incoming warehouse transfers</h2><p>Confirm physical delivery before dispatched goods become branch sellable stock.</p></div>
          </div>
          {incomingTransfersQuery.isPending || incomingItemsQuery.isPending ? (
            <div className="skeleton table-skeleton" />
          ) : incomingTransfersQuery.data?.length ? (
            <div className="table-scroll">
              <table>
                <thead><tr><th>Transfer</th><th>Dispatched</th><th>Products</th><th>Action</th></tr></thead>
                <tbody>
                  {incomingTransfersQuery.data.map((transfer) => {
                    const items = (incomingItemsQuery.data ?? []).filter((item) => item.transfer_id === transfer.id);
                    return (
                      <tr key={transfer.id}>
                        <td><strong>{transfer.transfer_reference}</strong></td>
                        <td>{transfer.dispatched_at ? new Intl.DateTimeFormat("en-TZ", { timeZone: "Africa/Dar_es_Salaam", dateStyle: "medium", timeStyle: "short" }).format(new Date(transfer.dispatched_at)) : "—"}</td>
                        <td>{items.map((item) => {
                          const product = consolidated.find((entry) => entry.product_id === item.product_id);
                          return <div key={item.id}>{product?.product_name ?? "Product"}: {item.dispatched_quantity}</div>;
                        })}</td>
                        <td><button className="button button--primary" disabled={receiveMutation.isPending} onClick={() => receiveMutation.mutate(transfer)}>Confirm full receipt</button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState icon={Warehouse} title="No incoming transfers" detail="Warehouse dispatches for your branch will appear here." />
          )}
        </section>
      )}
      <section className="surface-card table-card">
        <div className="surface-heading">
          <div><h2>{profile.role === "owner" ? "Company inventory" : "Branch inventory"}</h2><p>{profile.role === "owner" ? "Consolidated view across the warehouse and every active branch." : "Stock at your assigned branch."}</p></div>
          <label className="search-field search-field--compact"><Search size={16} /><input placeholder="Search name or SKU" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        </div>
        {query.isPending ? <div className="skeleton table-skeleton" /> : query.data?.length ? (
          <div className="table-scroll">
            <table className="consolidated-inventory-table">
              <thead><tr><th>Product</th><th>SKU</th>{locationNames.map((name) => <th key={name}>{/warehouse|godown/i.test(name) ? "Godown" : name}</th>)}<th>Total</th></tr></thead>
              <tbody>
                {consolidated.map((product) => {
                  const total = locationNames.reduce((sum, name) => sum + (product.locations[name] ?? 0), 0);
                  return <tr key={product.product_id}><td><strong>{product.product_name}</strong><small>{product.unit_abbreviation}</small></td><td>{product.sku}</td>{locationNames.map((name) => <td key={name}>{product.locations[name] ?? 0}</td>)}<td><strong>{total}</strong></td></tr>;
                })}
              </tbody>
            </table>
          </div>
        ) : <EmptyState icon={Warehouse} title="No stock records" detail="Stock will appear after the Owner imports products with an opening quantity or records a receipt." />}
      </section>
      {profile.role === "owner" && <section className="surface-card distribution-card">
        <div className="surface-heading">
          <div><h2>Warehouse distribution simulator</h2><p>Illustrative cement dispatch workflow for the 1,000-bag example.</p></div>
          <button className="text-button" type="button" onClick={() => { setBranchAllocations({ "Branch 1": 300, "Branch 2": 250, "Branch 3": 200 }); setDispatched(true); setReceived(false); }}><RotateCcw size={14} /> Reset example</button>
        </div>
        <div className="distribution-grid">
          <div>
            <label className="field"><span>Initial warehouse quantity</span><input type="number" value={initialWarehouse} disabled /></label>
            {Object.entries(branchAllocations).map(([branch, quantity]) => (
              <label className="field" key={branch}><span>{branch} allocation</span><input type="number" min="0" max={initialWarehouse} value={quantity} onChange={(event) => setBranchAllocations((current) => ({ ...current, [branch]: Number(event.target.value) }))} /></label>
            ))}
            <div className="distribution-controls">
              <button className="button" type="button" onClick={() => { setDispatched(true); setReceived(false); }} disabled={!dispatched}>Dispatched</button>
              <button className="button button--primary" type="button" onClick={() => setReceived(true)} disabled={!dispatched || received}>Confirm received</button>
            </div>
          </div>
          <div className="distribution-results">
            <div><span>Remaining warehouse stock</span><strong>{remainingWarehouse}</strong><small>bags</small></div>
            {Object.entries(branchAllocations).map(([branch, quantity]) => <div key={branch}><span>{branch}</span><strong>{received ? quantity : 0}</strong><small>{received ? "bags received" : "awaiting receipt"}</small></div>)}
            <div><span>In transit</span><strong>{inTransit}</strong><small>bags</small></div>
            <div className="distribution-total"><span>Total company stock</span><strong>{remainingWarehouse + (received ? allocated : 0)}</strong><small>bags</small></div>
          </div>
        </div>
      </section>}
    </>
  );
}
