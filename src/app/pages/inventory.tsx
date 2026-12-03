import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search, Warehouse } from "lucide-react";
import type { CrossBranchStockRecord } from "../../lib/database.types";
import { supabase } from "../../lib/supabase";
import { EmptyState, PageIntro, QueryError } from "../shared";

export function InventoryPage() {
  const [search, setSearch] = useState("");
  const query = useQuery({
    queryKey: ["cross-branch-stock", search],
    queryFn: async () => {
      if (!supabase) return [];
      const { data, error } = await supabase.rpc("get_cross_branch_stock", { p_search: search.trim() });
      if (error) throw error;
      return data as CrossBranchStockRecord[];
    },
  });
  return (
    <>
      <PageIntro eyebrow="LOCATION-BASED STOCK" title="Inventory visibility" description="Stock quantities only. Purchase costs and profit data are not included in this view." />
      {query.isError && <QueryError />}
      <section className="surface-card table-card">
        <div className="surface-heading">
          <div><h2>Stock by location</h2><p>Values are stored in the product’s base measurement unit.</p></div>
          <label className="search-field search-field--compact"><Search size={16} /><input placeholder="Search name or SKU" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        </div>
        {query.isPending ? <div className="skeleton table-skeleton" /> : query.data?.length ? (
          <div className="table-scroll"><table><thead><tr><th>Product</th><th>SKU</th><th>Location</th><th>Type</th><th>Available</th><th>Last updated</th></tr></thead><tbody>
            {query.data.map((row, index) => <tr key={`${row.product_id}-${row.location_name}-${index}`}><td><strong>{row.product_name}</strong></td><td>{row.sku}</td><td>{row.location_name}</td><td>{row.location_type === "warehouse" ? "Central warehouse" : "Branch"}</td><td>{row.quantity} {row.unit_abbreviation}</td><td>{new Intl.DateTimeFormat("en-TZ", { timeZone: "Africa/Dar_es_Salaam", dateStyle: "medium", timeStyle: "short" }).format(new Date(row.last_updated))}</td></tr>)}
          </tbody></table></div>
        ) : <EmptyState icon={Warehouse} title="No stock records" detail="Stock will appear after the Owner imports products with an opening quantity or records a receipt." />}
      </section>
    </>
  );
}
