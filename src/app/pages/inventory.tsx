import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RotateCcw, Search, Warehouse } from "lucide-react";
import type { CrossBranchStockRecord } from "../../lib/database.types";
import { supabase } from "../../lib/supabase";
import { EmptyState, PageIntro, QueryError } from "../shared";

export function InventoryPage() {
  const [search, setSearch] = useState("");
  const [branchAllocations, setBranchAllocations] = useState<Record<string, number>>({
    "Branch 1": 300,
    "Branch 2": 250,
    "Branch 3": 200,
  });
  const [dispatched, setDispatched] = useState(true);
  const [received, setReceived] = useState(false);
  const query = useQuery({
    queryKey: ["cross-branch-stock", search],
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

  return (
    <>
      <PageIntro eyebrow="LOCATION-BASED STOCK" title="Inventory visibility" description="Stock quantities only. Purchase costs and profit data are not included in this view." />
      {query.isError && <QueryError />}
      {query.data?.length ? (
        <section className="inventory-summary-grid" aria-label="Inventory summary">
          <article className="inventory-summary-card"><small>Warehouse stock value</small><strong>{locationNames.filter((name) => /warehouse|godown/i.test(name)).length ? "Location live" : "Not configured"}</strong><span>Central warehouse</span></article>
          <article className="inventory-summary-card"><small>Branch stock value</small><strong>Live</strong><span>{locationNames.filter((name) => !/warehouse|godown/i.test(name)).length} active locations</span></article>
          <article className="inventory-summary-card"><small>In transit</small><strong>{inTransit}</strong><span>units awaiting confirmation</span></article>
          <article className="inventory-summary-card"><small>Total company stock</small><strong>{consolidated.reduce((sum, product) => sum + Object.values(product.locations).reduce((productSum, quantity) => productSum + quantity, 0), 0)}</strong><span>across all locations</span></article>
        </section>
      ) : null}
      <section className="surface-card table-card">
        <div className="surface-heading">
          <div><h2>Company inventory</h2><p>Consolidated view across the warehouse and every active branch.</p></div>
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
      <section className="surface-card distribution-card">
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
      </section>
    </>
  );
}
