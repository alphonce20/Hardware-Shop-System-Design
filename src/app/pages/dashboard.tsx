import { ArrowDownLeft, ArrowRight, Building2, Check, CircleDollarSign, ShieldCheck, ShoppingCart, Users, WalletCards, Warehouse } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import type { DashboardSummary } from "../../lib/database.types";
import { formatTzs } from "../../lib/money";
import { supabase } from "../../lib/supabase";
import { Metric, PageIntro, QueryError } from "../shared";
import { useWorkspace } from "../workspace-context";

export function DashboardPage() {
  const { profile, selectedBranchId, branches } = useWorkspace();
  const summaryQuery = useQuery({
    queryKey: ["dashboard", selectedBranchId],
    queryFn: async () => {
      if (!supabase) throw new Error("Backend unavailable");
      const { data, error } = await supabase.rpc("get_dashboard_summary", {
        p_day: new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Dar_es_Salaam" }).format(new Date()),
        p_branch_id: selectedBranchId,
      });
      if (error) throw error;
      return data as DashboardSummary;
    },
  });
  const summary = summaryQuery.data;
  const today = new Intl.DateTimeFormat("en-TZ", { timeZone: "Africa/Dar_es_Salaam", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date());
  const selectedName = branches.find((branch) => branch.id === selectedBranchId)?.name;

  return (
    <>
      <PageIntro eyebrow={today.toUpperCase()} title={`Good day, ${profile.full_name.split(" ")[0]}`} description={`${selectedName ? `${selectedName} performance` : "Consolidated branch performance"} · Live figures from recorded transactions.`}
        actions={<Link className="button button--primary" to="/pos"><ShoppingCart size={17} /> New sale</Link>} />
      {summaryQuery.isError && <QueryError />}
      {summaryQuery.isPending ? <div className="metrics-grid">{[1, 2, 3, 4].map((item) => <div className="skeleton metric-skeleton" key={item} />)}</div> : summary && (
        <section className="metrics-grid" aria-label="Business summary">
          <Metric icon={CircleDollarSign} label="Sales today" value={formatTzs(summary.sales_today)} note={`${summary.transactions_today} completed sales`} tone="green" />
          <Metric icon={WalletCards} label="Cash recorded" value={formatTzs(summary.cash_collected_today)} note="Externally received, recorded here" tone="blue" />
          <Metric icon={ArrowDownLeft} label="Mobile money recorded" value={formatTzs(summary.mobile_collected_today)} note="Recorded settlement only" tone="amber" />
          <Metric icon={ArrowDownLeft} label="Debt repayments" value={formatTzs(summary.debt_repayments_today)} note="Previously recorded debts collected" tone="amber" />
          <Metric icon={CircleDollarSign} label="Credit sales today" value={formatTzs(summary.credit_sales_today)} note="Customer Madeni, not collected cash" tone="violet" />
          <Metric icon={WalletCards} label="Daily expenses" value={formatTzs(summary.operating_expenses_today ?? "0")} note="Approved operating expenses" tone="blue" />
          <Metric icon={CircleDollarSign} label="Net money movement" value={formatTzs(
            Number(summary.cash_collected_today) + Number(summary.debt_repayments_today) - Number(summary.cash_expenses_today ?? 0),
          )} note="Cash collections and repayments less cash expenses" tone="green" />
          <Metric icon={Users} label="Outstanding Madeni" value={formatTzs(summary.outstanding_debt)} note={`New today: ${formatTzs(summary.new_debt_today)}`} tone="violet" />
          {profile.role === "owner" && summary.gross_profit_today !== null && (
            <Metric icon={CircleDollarSign} label="Gross profit" value={formatTzs(summary.gross_profit_today)} note="Sales less recorded cost of goods sold" tone="green" />
          )}
          <Metric icon={Building2} label="Bank transfers recorded" value={formatTzs(summary.bank_collected_today)} note="Recorded settlement only" tone="blue" />
        </section>
      )}
      <section className="dashboard-lower">
        <article className="surface-card dashboard-card">
          <div className="surface-heading"><div><h2>Daily operations</h2><p>Choose an action to continue work.</p></div><span className="status-pill"><i /> Live data</span></div>
          <div className="quick-actions">
            <Link to="/pos"><span className="quick-action-icon green"><ShoppingCart size={19} /></span><span><b>Record a sale</b><small>Record external collection or customer credit</small></span><ArrowRight size={17} /></Link>
            <Link to="/customers"><span className="quick-action-icon blue"><Users size={19} /></span><span><b>Customer accounts</b><small>Review customer records and Madeni</small></span><ArrowRight size={17} /></Link>
            <Link to="/inventory"><span className="quick-action-icon amber"><Warehouse size={19} /></span><span><b>Check stock</b><small>View stock across branches and warehouse</small></span><ArrowRight size={17} /></Link>
          </div>
        </article>
        <article className="surface-card integrity-card">
          <span className="integrity-icon"><ShieldCheck size={21} /></span>
          <h2>Transactions stay accountable</h2>
          <p>Sales, stock movements, customer debt and journal entries are written together by database transactions. Browser screens cannot directly edit completed ledger records.</p>
          <div className="integrity-foot"><Check size={15} /> {profile.role === "owner" ? "Owner-wide view" : "Branch-scoped access"} <span>·</span> TZS · EAT</div>
        </article>
      </section>
    </>
  );
}
