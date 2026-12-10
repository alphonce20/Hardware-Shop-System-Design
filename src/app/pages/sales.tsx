import { useQuery } from "@tanstack/react-query";
import { ClipboardList } from "lucide-react";
import type { SaleRecord } from "../../lib/database.types";
import { formatTzs } from "../../lib/money";
import { supabase } from "../../lib/supabase";
import { EmptyState, PageIntro, QueryError } from "../shared";
import { useWorkspace } from "../workspace-context";

export function SalesPage() {
  const { branches, selectedBranchId } = useWorkspace();
  const salesQuery = useQuery({
    queryKey: ["sales", selectedBranchId],
    queryFn: async () => {
      if (!supabase) return [];
      let query = supabase.from("sales").select("id, receipt_number, total_amount, amount_collected, credit_amount, created_at, status, branch_id");
      if (selectedBranchId) query = query.eq("branch_id", selectedBranchId);
      const { data, error } = await query.order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      return data as SaleRecord[];
    },
  });
  const branchNames = new Map(branches.map((branch) => [branch.id, branch.name]));
  return (
    <>
      <PageIntro eyebrow="TRANSACTION RECORDS" title="Sales history" description="Completed transactions are retained. Corrections and reversals require a separate authorized workflow." />
      {salesQuery.isError && <QueryError />}
      <section className="surface-card table-card">
        <div className="surface-heading"><div><h2>Latest sales</h2><p>Up to 100 most recent records available to your role.</p></div><span className="record-count">{salesQuery.data?.length ?? 0} records</span></div>
        {salesQuery.isPending ? <div className="skeleton table-skeleton" /> : salesQuery.data?.length ? (
          <div className="table-scroll"><table><thead><tr><th>Receipt</th><th>Date · EAT</th><th>Branch</th><th>Status</th><th>Sale total</th><th>Collected</th><th>Madeni</th></tr></thead>
            <tbody>{salesQuery.data.map((sale) => <tr key={sale.id}>
              <td><strong>{sale.receipt_number}</strong></td>
              <td>{new Intl.DateTimeFormat("en-TZ", { timeZone: "Africa/Dar_es_Salaam", dateStyle: "medium", timeStyle: "short" }).format(new Date(sale.created_at))}</td>
              <td>{branchNames.get(sale.branch_id) ?? "Branch"}</td>
              <td><span className={`table-status ${sale.status}`}>{sale.status}</span></td>
              <td>{formatTzs(sale.total_amount)}</td><td>{formatTzs(sale.amount_collected)}</td><td>{formatTzs(sale.credit_amount)}</td>
            </tr>)}</tbody>
          </table></div>
        ) : <EmptyState icon={ClipboardList} title="No sales recorded" detail="Completed sales will appear here as soon as they are saved." />}
      </section>
    </>
  );
}
