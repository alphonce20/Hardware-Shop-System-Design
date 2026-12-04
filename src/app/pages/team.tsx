import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { UserCheck } from "lucide-react";
import type { OperatorDecision, Profile } from "../../lib/database.types";
import { supabase } from "../../lib/supabase";
import { EmptyState, PageIntro, QueryError, publicError } from "../shared";
import { useWorkspace } from "../workspace-context";

type Member = Profile;

export function TeamPage() {
  const { branches } = useWorkspace();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [choice, setChoice] = useState<Record<string, string>>({});
  const membersQuery = useQuery({
    queryKey: ["team"],
    queryFn: async () => {
      if (!supabase) return [];
      const { data, error: queryError } = await supabase
        .from("profiles")
        .select("id, organization_id, full_name, username, normalized_username, email, phone, role, branch_id, is_active, approval_status")
        .order("full_name");
      if (queryError) throw queryError;
      return data as Member[];
    },
  });
  const decide = useMutation({
    mutationFn: async ({ id, decision, branchId }: { id: string; decision: OperatorDecision; branchId: string | null }) => {
      if (!supabase) throw new Error("Backend unavailable");
      const { error: rpcError } = await supabase.rpc("review_operator_access", { p_profile_id: id, p_decision: decision, p_branch_id: branchId });
      if (rpcError) throw rpcError;
    },
    onSuccess: async () => {
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ["team"] });
    },
    onError: (err) => setError(publicError(err, "The decision could not be saved.")),
  });
  const branchName = (id: string | null) => branches.find((branch) => branch.id === id)?.name ?? "—";
  const members = membersQuery.data ?? [];
  const sorted = [...members].sort((a, b) => Number(b.approval_status === "pending") - Number(a.approval_status === "pending"));

  return (
    <>
      <PageIntro eyebrow="TEAM" title="Team & approvals" description="Owners share this company workspace. Branch operators belong to one assigned branch and wait for approval before access." />
      {error && <p className="form-error" role="alert">{error}</p>}
      {membersQuery.isError && <QueryError />}
      <section className="surface-card table-card">
        <div className="surface-heading"><div><h2>Organization members</h2><p>{members.filter((member) => member.approval_status === "pending").length} waiting for approval</p></div><span className="record-count">{members.length} members</span></div>
        {membersQuery.isPending ? <div className="skeleton table-skeleton" /> : sorted.length ? (
          <div className="table-scroll"><table><thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Phone / email</th><th>Branch</th><th>Status</th><th>Action</th></tr></thead><tbody>
            {sorted.map((member) => {
              const selected = choice[member.id] ?? member.branch_id ?? "";
              const status = member.approval_status === "approved" ? (member.is_active ? "Active" : "Deactivated") : member.approval_status === "pending" ? "Pending" : "Rejected";
              const tone = status === "Active" ? "completed" : status === "Pending" ? "pending" : "rejected";
              const run = (decision: OperatorDecision) => decide.mutate({ id: member.id, decision, branchId: selected || null });
              const needsBranch = member.approval_status === "pending" || (member.approval_status === "approved" && !member.is_active);
              return (
                <tr key={member.id}>
                  <td><strong>{member.full_name}</strong></td>
                  <td>{member.username ?? member.normalized_username ?? "—"}</td>
                  <td>{member.role === "owner" ? "Owner" : "Branch Operator"}</td>
                  <td>{member.email ?? member.phone ?? "—"}</td>
                  <td>{needsBranch ? (
                    <select aria-label={`Branch for ${member.full_name}`} value={selected} onChange={(event) => setChoice((current) => ({ ...current, [member.id]: event.target.value }))}>
                      <option value="">Select…</option>
                      {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
                    </select>
                  ) : branchName(member.branch_id)}</td>
                  <td><span className={`table-status ${tone}`}>{status}</span></td>
                  <td>
                    {member.approval_status === "pending" && <><button className="button button--primary" disabled={decide.isPending || !selected} onClick={() => run("approve")}>Approve</button> <button className="button" disabled={decide.isPending} onClick={() => run("reject")}>Reject</button></>}
                    {member.approval_status === "approved" && member.is_active && <button className="button" disabled={decide.isPending} onClick={() => run("deactivate")}>Deactivate</button>}
                    {member.approval_status === "approved" && !member.is_active && <button className="button" disabled={decide.isPending || !selected} onClick={() => run("reactivate")}>Reactivate</button>}
                  </td>
                </tr>
              );
            })}
          </tbody></table></div>
        ) : <EmptyState icon={UserCheck} title="No operators yet" detail="Operators who register will appear here for approval." />}
      </section>
    </>
  );
}
