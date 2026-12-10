import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Plus, ReceiptText, RotateCcw, X } from "lucide-react";
import type { DailyExpenseRecord, ExpenseCategoryRecord } from "../../lib/database.types";
import { formatTzs, parseTzsInput } from "../../lib/money";
import { supabase } from "../../lib/supabase";
import { EmptyState, PageIntro, QueryError, publicError } from "../shared";
import { useWorkspace } from "../workspace-context";

export function ExpensesPage() {
  const { profile, branches, selectedBranchId } = useWorkspace();
  const queryClient = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const [categoryId, setCategoryId] = useState("");
  const [expenseDate, setExpenseDate] = useState(() => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Dar_es_Salaam" }).format(new Date()));
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<DailyExpenseRecord["payment_method"]>("cash");
  const [paidTo, setPaidTo] = useState("");
  const [receiptUrl, setReceiptUrl] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [categoryName, setCategoryName] = useState("");
  const [reverseExpense, setReverseExpense] = useState<DailyExpenseRecord | null>(null);
  const [reverseReason, setReverseReason] = useState("");

  const branchId = profile.role === "owner" ? selectedBranchId : profile.branch_id;

  const categoriesQuery = useQuery({
    queryKey: ["expense-categories"],
    queryFn: async () => {
      if (!supabase) return [];
      const { data, error } = await supabase
        .from("expense_categories")
        .select("id, organization_id, name, is_active, created_by, created_at")
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      return data as ExpenseCategoryRecord[];
    },
  });

  const expensesQuery = useQuery({
    queryKey: ["daily-expenses", branchId],
    queryFn: async () => {
      if (!supabase) return [];
      let query = supabase
        .from("daily_expenses")
        .select("id, organization_id, branch_id, category_id, reference_number, expense_date, description, amount, payment_method, paid_to, receipt_url, notes, approval_status, approved_by, approved_at, rejection_reason, recorded_by, client_transaction_id, cancelled_at, cancellation_reason, created_at")
        .order("expense_date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(500);
      if (branchId) query = query.eq("branch_id", branchId);
      const { data, error } = await query;
      if (error) throw error;
      return data as DailyExpenseRecord[];
    },
  });

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["daily-expenses"] }),
      queryClient.invalidateQueries({ queryKey: ["expense-categories"] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
    ]);
  };

  const createCategoryMutation = useMutation({
    mutationFn: async () => {
      if (!supabase) throw new Error("Backend unavailable");
      if (!categoryName.trim()) throw new Error("Enter a category name.");
      const { error: categoryError } = await supabase
        .from("expense_categories")
        .insert({ organization_id: profile.organization_id, name: categoryName.trim(), created_by: profile.id });
      if (categoryError) throw categoryError;
      setCategoryName("");
    },
    onSuccess: async () => {
      setNotice("Expense category saved.");
      await refresh();
    },
    onError: (reason) => setError(publicError(reason, "The category could not be saved.")),
  });

  const expenseMutation = useMutation({
    mutationFn: async () => {
      if (!supabase) throw new Error("Backend unavailable");
      if (!branchId) throw new Error("Select a branch.");
      if (!categoryId) throw new Error("Select an expense category.");
      const parsedAmount = parseTzsInput(amount);
      if (!parsedAmount || Number(parsedAmount) <= 0) throw new Error("Enter a valid expense amount.");
      const { data, error: expenseError } = await supabase.rpc("record_daily_expense", {
        p_branch_id: branchId,
        p_category_id: categoryId,
        p_expense_date: expenseDate,
        p_description: description.trim(),
        p_amount: Number(parsedAmount),
        p_payment_method: paymentMethod,
        p_paid_to: paidTo.trim() || null,
        p_receipt_url: receiptUrl.trim() || null,
        p_notes: notes.trim() || null,
        p_client_transaction_id: crypto.randomUUID(),
      });
      if (expenseError) throw expenseError;
      return data;
    },
    onSuccess: async () => {
      setShowForm(false);
      setDescription("");
      setAmount("");
      setPaidTo("");
      setReceiptUrl("");
      setNotes("");
      setError(null);
      setNotice("Daily expense recorded.");
      await refresh();
    },
    onError: (reason) => setError(publicError(reason, "The expense could not be recorded.")),
  });

  const approvalMutation = useMutation({
    mutationFn: async ({ expenseId, decision }: { expenseId: string; decision: "approved" | "rejected" }) => {
      if (!supabase) throw new Error("Backend unavailable");
      const { error: approvalError } = await supabase.rpc("approve_daily_expense", {
        p_expense_id: expenseId,
        p_decision: decision,
        p_reason: decision === "rejected" ? "Rejected by the Owner" : null,
      });
      if (approvalError) throw approvalError;
    },
    onSuccess: async () => {
      setNotice("Expense approval updated.");
      await refresh();
    },
    onError: (reason) => setError(publicError(reason, "The approval could not be updated.")),
  });

  const reverseMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !reverseExpense) throw new Error("Select an expense.");
      if (reverseReason.trim().length < 3) throw new Error("Enter a reason for reversal.");
      const { error: reverseError } = await supabase.rpc("reverse_daily_expense", {
        p_expense_id: reverseExpense.id,
        p_reason: reverseReason.trim(),
      });
      if (reverseError) throw reverseError;
    },
    onSuccess: async () => {
      setReverseExpense(null);
      setReverseReason("");
      setNotice("Expense reversed. The financial history was preserved.");
      await refresh();
    },
    onError: (reason) => setError(publicError(reason, "The expense could not be reversed.")),
  });

  const categoryMap = useMemo(
    () => new Map((categoriesQuery.data ?? []).map((category) => [category.id, category.name])),
    [categoriesQuery.data],
  );
  const branchMap = useMemo(() => new Map(branches.map((branch) => [branch.id, branch.name])), [branches]);
  const total = (expensesQuery.data ?? [])
    .filter((expense) => expense.approval_status === "approved")
    .reduce((sum, expense) => sum + Number(expense.amount), 0);

  return (
    <>
      <PageIntro
        eyebrow="MATUMIZI YA SIKU"
        title="Daily expenses"
        description="Record real operating expenses separately from inventory purchases."
        actions={<button className="button button--primary" onClick={() => setShowForm((open) => !open)}><Plus size={17} /> Record expense</button>}
      />
      {notice && <p className="form-success" role="status">{notice}</p>}
      {error && <QueryError message={error} />}
      {showForm && (
        <form className="surface-card inline-form" onSubmit={(event) => { event.preventDefault(); setError(null); expenseMutation.mutate(); }}>
          <div className="surface-heading">
            <div><h2>New daily expense</h2><p>{branchId ? "This record is restricted to the selected branch." : "Select a branch first."}</p></div>
            <button type="button" className="icon-button" onClick={() => setShowForm(false)} aria-label="Close"><X size={17} /></button>
          </div>
          <div className="form-grid form-grid--three">
            <label className="field"><span>Expense date</span><input type="date" required value={expenseDate} onChange={(event) => setExpenseDate(event.target.value)} /></label>
            <label className="field"><span>Category</span><select required value={categoryId} onChange={(event) => setCategoryId(event.target.value)}><option value="">Select category…</option>{(categoriesQuery.data ?? []).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
            <label className="field"><span>Amount (TZS)</span><input required type="number" min="0.01" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
            <label className="field"><span>Payment method</span>
              <select value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value as DailyExpenseRecord["payment_method"])}>
                <option value="cash">Cash</option><option value="mpesa">M-Pesa</option><option value="mixx_by_yas">Mixx by Yas</option><option value="tigo_pesa">Tigo Pesa</option><option value="airtel_money">Airtel Money</option><option value="halopesa">HaloPesa</option><option value="bank_transfer">Bank transfer</option><option value="other">Other</option>
              </select>
            </label>
            <label className="field"><span>Paid to / recipient</span><input value={paidTo} onChange={(event) => setPaidTo(event.target.value)} /></label>
            <label className="field"><span>Receipt URL (optional)</span><input type="url" value={receiptUrl} onChange={(event) => setReceiptUrl(event.target.value)} /></label>
            <label className="field" style={{ gridColumn: "1 / -1" }}><span>Description</span><input required value={description} onChange={(event) => setDescription(event.target.value)} /></label>
            <label className="field" style={{ gridColumn: "1 / -1" }}><span>Notes (optional)</span><input value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
          </div>
          <button className="button button--primary" disabled={expenseMutation.isPending || !branchId}>{expenseMutation.isPending ? "Saving…" : "Save expense"}</button>
        </form>
      )}
      {profile.role === "owner" && (
        <form className="surface-card inline-form" onSubmit={(event) => { event.preventDefault(); setError(null); createCategoryMutation.mutate(); }}>
          <div className="form-grid">
            <label className="field"><span>New expense category</span><input value={categoryName} onChange={(event) => setCategoryName(event.target.value)} placeholder="e.g. Insurance" /></label>
            <button className="button" type="submit" disabled={createCategoryMutation.isPending}>{createCategoryMutation.isPending ? "Saving…" : "Add category"}</button>
          </div>
        </form>
      )}
      {(expensesQuery.isError || categoriesQuery.isError) && <QueryError />}
      <section className="surface-card table-card">
        <div className="surface-heading">
          <div><h2>Expense history</h2><p>Up to 500 recent records. Approved records remain in historical reports.</p></div>
          <span className="record-count">{formatTzs(total)} recognized</span>
        </div>
        {expensesQuery.isPending ? <div className="skeleton table-skeleton" /> : expensesQuery.data?.length ? (
          <div className="table-scroll">
            <table>
              <thead><tr><th>Reference</th><th>Date</th><th>Branch</th><th>Category</th><th>Description</th><th>Payment</th><th>Amount</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>{expensesQuery.data.map((expense) => (
                <tr key={expense.id}>
                  <td><strong>{expense.reference_number}</strong></td>
                  <td>{expense.expense_date}</td>
                  <td>{branchMap.get(expense.branch_id) ?? "Branch"}</td>
                  <td>{categoryMap.get(expense.category_id) ?? "Expense"}</td>
                  <td>{expense.description}</td>
                  <td>{expense.payment_method.replaceAll("_", " ")}</td>
                  <td>{formatTzs(expense.amount)}</td>
                  <td><span className={`table-status ${expense.approval_status === "approved" ? "completed" : "reversed"}`}>{expense.approval_status}</span></td>
                  <td>
                    {profile.role === "owner" && expense.approval_status === "pending" && (
                      <button className="table-link" disabled={approvalMutation.isPending} onClick={() => approvalMutation.mutate({ expenseId: expense.id, decision: "approved" })}><Check size={13} /> Approve</button>
                    )}
                    {profile.role === "owner" && expense.approval_status !== "cancelled" && (
                      <button className="table-link table-link--danger" onClick={() => setReverseExpense(expense)}><RotateCcw size={13} /> Reverse</button>
                    )}
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <EmptyState icon={ReceiptText} title="No expenses recorded" detail="Daily operating expenses will appear here." />}
      </section>
      {reverseExpense && (
        <div className="modal-backdrop" role="presentation" onClick={() => setReverseExpense(null)}>
          <section className="dialog-card" role="dialog" aria-modal="true" onClick={(event) => event.stopPropagation()}>
            <button className="dialog-close icon-button" onClick={() => setReverseExpense(null)} aria-label="Close"><X size={17} /></button>
            <h2>Reverse expense</h2>
            <p>{reverseExpense.reference_number} · {formatTzs(reverseExpense.amount)}</p>
            <label className="field"><span>Reason</span><input autoFocus required value={reverseReason} onChange={(event) => setReverseReason(event.target.value)} /></label>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="button button--primary button--wide" disabled={reverseMutation.isPending} onClick={() => reverseMutation.mutate()}>{reverseMutation.isPending ? "Reversing…" : "Reverse expense"}</button>
          </section>
        </div>
      )}
    </>
  );
}
