import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BellRing, Check } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { STOCK_LEVELS_KEY, useStockLevels } from "../stock-levels";
import { EmptyState, PageIntro, QueryError, publicError } from "../shared";
import { useWorkspace } from "../workspace-context";

export function AlertsPage() {
  const { selectedBranchId } = useWorkspace();
  const queryClient = useQueryClient();
  const levels = useStockLevels();
  const [showAll, setShowAll] = useState(false);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const saveMutation = useMutation({
    mutationFn: async ({ branchId, productId, value }: { branchId: string; productId: string; value: string }) => {
      if (!supabase) throw new Error("Backend unavailable");
      const { error: rpcError } = await supabase.rpc("set_stock_threshold", { p_branch_id: branchId, p_product_id: productId, p_min_quantity: Number(value) });
      if (rpcError) throw rpcError;
    },
    onSuccess: async (_data, variables) => {
      setError(null);
      setEdits((current) => {
        const next = { ...current };
        delete next[`${variables.branchId}|${variables.productId}`];
        return next;
      });
      await queryClient.invalidateQueries({ queryKey: STOCK_LEVELS_KEY });
    },
    onError: (err) => setError(publicError(err, "The stock-out limit could not be saved.")),
  });

  const scoped = (levels.data ?? []).filter((level) => !selectedBranchId || level.branch_id === selectedBranchId);
  const rows = showAll ? scoped : scoped.filter((level) => level.status !== "ok");
  const outCount = scoped.filter((level) => level.status === "out").length;
  const lowCount = scoped.filter((level) => level.status === "low").length;

  return (
    <>
      <PageIntro eyebrow="STOCK ALERTS" title="Stock-out notifications" description="Products at or below their alert limit. Set the limit per product and branch; the default comes from the product's reorder level."
        actions={<button className="button" onClick={() => setShowAll((value) => !value)}>{showAll ? "Show alerts only" : "Show all products"}</button>} />
      {error && <p className="form-error" role="alert">{error}</p>}
      {levels.isError && <QueryError />}
      <section className="surface-card table-card">
        <div className="surface-heading"><div><h2>{outCount} out of stock · {lowCount} running low</h2><p>Warehouse availability is shown so you know where to request more from.</p></div><span className="record-count">{rows.length} rows</span></div>
        {levels.isPending ? <div className="skeleton table-skeleton" /> : rows.length ? (
          <div className="table-scroll"><table><thead><tr><th>Product</th><th>Branch</th><th>Available</th><th>Alert limit</th><th>Suggested reorder</th><th>Warehouse</th><th>Status</th></tr></thead><tbody>
            {rows.map((level) => {
              const key = `${level.branch_id}|${level.product_id}`;
              const editing = edits[key];
              return (
                <tr key={key}>
                  <td><strong>{level.product_name}</strong><br /><span className="muted">{level.sku}</span></td>
                  <td>{level.branch_name}</td>
                  <td>{level.available} {level.unit_abbreviation}</td>
                  <td>
                    <form className="inline-form" onSubmit={(event) => { event.preventDefault(); if (editing !== undefined) saveMutation.mutate({ branchId: level.branch_id, productId: level.product_id, value: editing }); }}>
                      <input className="inline-input" aria-label={`Alert limit for ${level.product_name}`} type="number" min="0" step="0.001" value={editing ?? level.minimum} onChange={(event) => setEdits((current) => ({ ...current, [key]: event.target.value }))} />
                      {editing !== undefined && <button className="icon-button" aria-label="Save limit" disabled={saveMutation.isPending}><Check size={16} /></button>}
                    </form>
                  </td>
                  <td>{level.suggested_reorder} {level.unit_abbreviation}</td>
                  <td>{level.warehouse_available} {level.unit_abbreviation}</td>
                  <td><span className={`table-status ${level.status}`}>{level.status === "out" ? "Out of stock" : level.status === "low" ? "Low" : "OK"}</span></td>
                </tr>
              );
            })}
          </tbody></table></div>
        ) : <EmptyState icon={BellRing} title="No stock alerts" detail="Every product is above its alert limit." />}
      </section>
    </>
  );
}
