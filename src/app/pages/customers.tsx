import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Users, WalletCards, X } from "lucide-react";
import type { CustomerDebtRecord, CustomerRecord, SettlementMethod } from "../../lib/database.types";
import { formatTzs, parseTzsInput } from "../../lib/money";
import { supabase } from "../../lib/supabase";
import { EmptyState, PageIntro, QueryError, publicError } from "../shared";
import { useWorkspace } from "../workspace-context";

export function CustomersPage() {
  const { profile, branches, selectedBranchId } = useWorkspace();
  const queryClient = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [editing, setEditing] = useState<CustomerRecord | null>(null);
  const [editName, setEditName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [repayment, setRepayment] = useState<{ id: string; name: string } | null>(null);
  const [repaymentAmount, setRepaymentAmount] = useState("");
  const [repaymentMethod, setRepaymentMethod] = useState<SettlementMethod>("cash");
  const [newDebt, setNewDebt] = useState<{ id: string; name: string } | null>(null);
  const [debtAmount, setDebtAmount] = useState("");
  const [debtDueDate, setDebtDueDate] = useState("");
  const [debtNote, setDebtNote] = useState("");
  const [debtBranchId, setDebtBranchId] = useState("");
  const [debtTransactionId, setDebtTransactionId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const customersQuery = useQuery({
    queryKey: ["customers"],
    queryFn: async () => {
      if (!supabase) return [];
      const { data, error } = await supabase.from("customers").select("id, organization_id, full_name, phone_normalized, email, address, customer_type, is_active, created_by, created_at").eq("is_active", true).order("full_name");
      if (error) throw error;
      return data as CustomerRecord[];
    },
  });
  const debtsQuery = useQuery({
    queryKey: ["customer-debts", selectedBranchId],
    queryFn: async () => {
      if (!supabase) return [];
      let query = supabase.from("customer_debts").select("id, organization_id, customer_id, branch_id, sale_id, original_amount, outstanding_amount, due_date, created_at").gt("outstanding_amount", 0).order("created_at");
      if (selectedBranchId) query = query.eq("branch_id", selectedBranchId);
      const { data, error } = await query;
      if (error) throw error;
      return data as CustomerDebtRecord[];
    },
  });
  const refresh = async () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ["customers"] }),
    queryClient.invalidateQueries({ queryKey: ["customer-debts"] }),
    queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
  ]);
  const createCustomer = useMutation({
    mutationFn: async () => {
      if (!supabase) throw new Error("Backend unavailable");
      const { error: createError } = await supabase.rpc("register_customer", { p_full_name: fullName.trim(), p_phone: phone.trim() || null, p_email: email.trim() || null });
      if (createError) throw createError;
    },
    onSuccess: async () => { setShowForm(false); setFullName(""); setPhone(""); setEmail(""); setError(null); await refresh(); },
    onError: (reason) => setError(publicError(reason, "Customer could not be registered. Check the phone number and try again.")),
  });
  const updateCustomer = useMutation({
    mutationFn: async () => {
      if (!supabase || !editing) throw new Error("Select a customer.");
      const { error: updateError } = await supabase.rpc("update_customer_details", {
        p_customer_id: editing.id,
        p_full_name: editName.trim(),
        p_phone: editPhone.trim() || null,
        p_email: editEmail.trim() || null,
      });
      if (updateError) throw updateError;
    },
    onSuccess: async () => { setEditing(null); setError(null); await refresh(); },
    onError: (reason) => setError(publicError(reason, "Customer details could not be updated.")),
  });
  const recordRepayment = useMutation({
    mutationFn: async () => {
      if (!supabase || !repayment) throw new Error("Select a customer.");
      const amount = parseTzsInput(repaymentAmount);
      if (!amount || Number(amount) <= 0) throw new Error("Enter a valid repayment amount.");
      const { error: repaymentError } = await supabase.rpc("record_scoped_debt_repayment", {
        p_customer_id: repayment.id,
        p_branch_id: profile.role === "owner" ? selectedBranchId ?? branches[0]?.id ?? null : profile.branch_id,
        p_amount: Number(amount),
        p_method: repaymentMethod,
        p_client_transaction_id: crypto.randomUUID(),
        p_debt_branch_id: selectedBranchId,
      });
      if (repaymentError) throw repaymentError;
    },
    onSuccess: async () => { setRepayment(null); setRepaymentAmount(""); setError(null); await refresh(); },
    onError: (reason) => setError(publicError(reason, "Repayment was not recorded. No funds were moved.")),
  });
  const addDebt = useMutation({
    mutationFn: async () => {
      if (!supabase || !newDebt) throw new Error("Select a customer.");
      const amount = parseTzsInput(debtAmount);
      if (!amount || Number(amount) <= 0) throw new Error("invalid_debt_amount");
      const branchId = debtBranchId || selectedBranchId || branches[0]?.id;
      if (!branchId) throw new Error("Select a branch.");
      const { error: debtError } = await supabase.rpc("add_customer_debt", {
        p_customer_id: newDebt.id,
        p_branch_id: branchId,
        p_amount: Number(amount),
        p_due_date: debtDueDate || null,
        p_note: debtNote.trim() || null,
        p_client_transaction_id: debtTransactionId,
      });
      if (debtError) throw debtError;
    },
    onSuccess: async () => { setNewDebt(null); setDebtAmount(""); setDebtDueDate(""); setDebtNote(""); setError(null); await refresh(); },
    onError: (reason) => setError(publicError(reason, "Madeni was not added. Check the amount and try again.")),
  });
  const customers = customersQuery.data ?? [];
  const debts = debtsQuery.data ?? [];
  const debtTotals = debts.reduce((totals, debt) => {
    totals.set(debt.customer_id, (totals.get(debt.customer_id) ?? 0) + Number(debt.outstanding_amount));
    return totals;
  }, new Map<string, number>());

  return (
    <>
      <PageIntro eyebrow="CUSTOMER LEDGER" title="Customers & Madeni" description="Balances reflect the selected branch. Repayments are recorded after external receipt."
        actions={<button className="button button--primary" onClick={() => setShowForm((open) => !open)}><Plus size={17} /> Register customer</button>} />
      {error && !newDebt && <QueryError message={error} />}
      {(customersQuery.isError || debtsQuery.isError) && <QueryError />}
      {showForm && <form className="surface-card inline-form" onSubmit={(event) => { event.preventDefault(); createCustomer.mutate(); }}>
        <div className="surface-heading"><div><h2>New customer</h2><p>Phone numbers are normalized for duplicate detection.</p></div><button type="button" className="icon-button" onClick={() => setShowForm(false)} aria-label="Close"><X size={17} /></button></div>
        <div className="form-grid"><label className="field"><span>Full name</span><input required value={fullName} onChange={(event) => setFullName(event.target.value)} /></label>
          <label className="field"><span>Phone number</span><input inputMode="tel" placeholder="+255…" value={phone} onChange={(event) => setPhone(event.target.value)} /></label>
          <label className="field"><span>Email (optional)</span><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} /></label></div>
        <button className="button button--primary" disabled={createCustomer.isPending}>{createCustomer.isPending ? "Saving…" : "Save customer"}</button>
      </form>}
      {editing && <div className="modal-backdrop" role="presentation" onClick={() => setEditing(null)}>
        <form className="dialog-card" role="dialog" aria-modal="true" aria-labelledby="edit-customer-title"
          onClick={(event) => event.stopPropagation()} onSubmit={(event) => { event.preventDefault(); setError(null); updateCustomer.mutate(); }}>
          <button type="button" className="dialog-close icon-button" onClick={() => setEditing(null)} aria-label="Close"><X size={17} /></button>
          <h2 id="edit-customer-title">Edit customer</h2><p>Customer details are shared across branches.</p>
          <label className="field"><span>Full name</span><input required minLength={2} maxLength={160} value={editName} onChange={(event) => setEditName(event.target.value)} /></label>
          <label className="field"><span>Phone number</span><input inputMode="tel" value={editPhone} onChange={(event) => setEditPhone(event.target.value)} /></label>
          <label className="field"><span>Email</span><input type="email" value={editEmail} onChange={(event) => setEditEmail(event.target.value)} /></label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="button button--primary button--wide" disabled={updateCustomer.isPending}>{updateCustomer.isPending ? "Saving…" : "Save changes"}</button>
        </form>
      </div>}
      {newDebt && <div className="modal-backdrop" role="presentation" onClick={() => setNewDebt(null)}>
        <section className="dialog-card" role="dialog" aria-modal="true" aria-labelledby="debt-dialog-title" onClick={(event) => event.stopPropagation()}>
          <button className="dialog-close icon-button" onClick={() => setNewDebt(null)} aria-label="Close"><X size={17} /></button>
          <span className="dialog-icon"><WalletCards size={21} /></span><h2 id="debt-dialog-title">Add Madeni</h2><p>{newDebt.name} · Adds an amount owed to the shared customer ledger.</p>
          <label className="field"><span>Amount owed (TZS)</span><input autoFocus type="number" min="0.01" step="0.01" value={debtAmount} onChange={(event) => setDebtAmount(event.target.value)} required /></label>
          <label className="field"><span>Branch</span><select value={debtBranchId || selectedBranchId || branches[0]?.id || ""} onChange={(event) => setDebtBranchId(event.target.value)}>{branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label>
          <label className="field"><span>Due date (optional)</span><input type="date" value={debtDueDate} onChange={(event) => setDebtDueDate(event.target.value)} /></label>
          <label className="field"><span>Note (optional)</span><input value={debtNote} onChange={(event) => setDebtNote(event.target.value)} /></label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="button button--primary button--wide" disabled={addDebt.isPending} onClick={() => addDebt.mutate()}>{addDebt.isPending ? "Saving…" : "Add Madeni"}</button>
        </section>
      </div>}
      {repayment && <div className="modal-backdrop" role="presentation" onClick={() => { setRepayment(null); }}>
        <section className="dialog-card" role="dialog" aria-modal="true" aria-labelledby="dialog-title" onClick={(event) => event.stopPropagation()}>
          <button className="dialog-close icon-button" onClick={() => { setRepayment(null); }} aria-label="Close"><X size={17} /></button>
          <>
            <span className="dialog-icon"><WalletCards size={21} /></span><h2 id="dialog-title">Record debt repayment</h2><p>{repayment.name} · This records money received externally. It does not initiate a payment.</p>
            <label className="field"><span>Amount received (TZS)</span><input autoFocus type="number" min="0.01" step="0.01" value={repaymentAmount} onChange={(event) => setRepaymentAmount(event.target.value)} required /></label>
            <label className="field"><span>Receiving method</span><select value={repaymentMethod} onChange={(event) => setRepaymentMethod(event.target.value as SettlementMethod)}><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option><option value="mpesa">M-Pesa</option><option value="mixx_by_yas">Mixx by Yas</option><option value="airtel_money">Airtel Money</option><option value="halopesa">HaloPesa</option><option value="other">Other</option></select></label>
            <button className="button button--primary button--wide" disabled={recordRepayment.isPending} onClick={() => recordRepayment.mutate()}>{recordRepayment.isPending ? "Recording…" : "Record repayment"}</button>
          </>
        </section>
      </div>}
      <section className="surface-card table-card">
        <div className="surface-heading"><div><h2>Customer accounts</h2><p>{selectedBranchId ? "Showing Madeni for the selected branch." : "Showing Madeni across all branches."}</p></div><span className="record-count">{customers.length} customers</span></div>
        {customersQuery.isPending || debtsQuery.isPending ? <div className="skeleton table-skeleton" /> : customers.length ? (
          <div className="table-scroll"><table><thead><tr><th>Customer</th><th>Phone</th><th>Outstanding</th><th>Action</th></tr></thead><tbody>
            {customers.map((customer) => <tr key={customer.id}><td><strong>{customer.full_name}</strong></td><td>{customer.phone_normalized ?? "—"}</td>
              <td>{formatTzs(debtTotals.get(customer.id) ?? 0)}</td>
              <td>{(debtTotals.get(customer.id) ?? 0) > 0 ? <button className="table-link" onClick={() => setRepayment({ id: customer.id, name: customer.full_name })}>Record repayment</button> : <span className="muted">No debt</span>}
                {(profile.role === "owner" || (debtTotals.get(customer.id) ?? 0) > 0) && <> <button className="table-link" onClick={() => { setError(null); setEditName(customer.full_name); setEditPhone(customer.phone_normalized ?? ""); setEditEmail(customer.email ?? ""); setEditing(customer); }}>Edit</button></>}
                {profile.role === "owner" && <> <button className="table-link" onClick={() => { setError(null); setDebtTransactionId(crypto.randomUUID()); setNewDebt({ id: customer.id, name: customer.full_name }); }}>Add Madeni</button></>}</td>
            </tr>)}
          </tbody></table></div>
        ) : <EmptyState icon={Users} title="No customer accounts" detail="Register a customer to create a shared profile or record a credit sale." />}
      </section>
    </>
  );
}
