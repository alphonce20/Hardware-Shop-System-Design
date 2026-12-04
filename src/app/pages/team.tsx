import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, UserCheck, X } from "lucide-react";
import type { OperatorDecision, Profile } from "../../lib/database.types";
import { supabase } from "../../lib/supabase";
import { EmptyState, PageIntro, QueryError, publicError } from "../shared";
import { useWorkspace } from "../workspace-context";

type Member = Profile;

export function TeamPage() {
  const { branches } = useWorkspace();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [showOwnerForm, setShowOwnerForm] = useState(false);
  const [ownerName, setOwnerName] = useState("");
  const [ownerUsername, setOwnerUsername] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [ownerInvitation, setOwnerInvitation] = useState<string | null>(null);
  const [ownerBusy, setOwnerBusy] = useState(false);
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
      <PageIntro
        eyebrow="TEAM"
        title="Team & approvals"
        description="Owners share this company workspace. Branch operators belong to one assigned branch and wait for approval before access."
        actions={
          <button className="button button--primary" type="button" onClick={() => { setShowOwnerForm((open) => !open); setOwnerInvitation(null); }}>
            <Plus size={16} /> Add Owner
          </button>
        }
      />
      {error && <p className="form-error" role="alert">{error}</p>}
      {membersQuery.isError && <QueryError />}
      {showOwnerForm && (
        <form
          className="surface-card product-form"
          onSubmit={(event) => {
            void (async () => {
              event.preventDefault();
              if (!supabase) return;
              setOwnerBusy(true);
              setError(null);
              setOwnerInvitation(null);
              const normalizedUsername = ownerUsername.trim().toLowerCase().replace(/[^a-z0-9._-]/g, "");
              if (!ownerName.trim() || !ownerEmail.trim() || normalizedUsername.length < 3) {
                setOwnerBusy(false);
                setError("Enter the Owner's name, email and a valid username.");
                return;
              }
              const { data, error: invitationError } = await supabase.rpc("create_owner_invitation", {
                p_full_name: ownerName.trim(),
                p_username: normalizedUsername,
                p_email: ownerEmail.trim(),
              });
              setOwnerBusy(false);
              if (invitationError) {
                setError(publicError(invitationError, "The Owner invitation could not be created."));
                return;
              }
              const invitation = Array.isArray(data) ? data[0] : null;
              if (!invitation) {
                setError("The invitation was not created.");
                return;
              }
              const link = `${window.location.origin}/register?owner_invitation=${encodeURIComponent(invitation.activation_token)}&email=${encodeURIComponent(ownerEmail.trim())}`;
              setOwnerInvitation(link);
              setOwnerName("");
              setOwnerUsername("");
              setOwnerEmail("");
              await queryClient.invalidateQueries({ queryKey: ["team"] });
            })();
          }}
        >
          <div className="surface-heading">
            <div><h2>Invite another Owner</h2><p>The new account will join this company immediately, with a separate name and login.</p></div>
            <button type="button" className="icon-button" onClick={() => setShowOwnerForm(false)} aria-label="Close"><X size={17} /></button>
          </div>
          <div className="form-grid form-grid--three">
            <label className="field"><span>Full name</span><input required value={ownerName} onChange={(event) => setOwnerName(event.target.value)} /></label>
            <label className="field"><span>Username</span><input required value={ownerUsername} onChange={(event) => setOwnerUsername(event.target.value)} /></label>
            <label className="field"><span>Email address</span><input required type="email" value={ownerEmail} onChange={(event) => setOwnerEmail(event.target.value)} /></label>
          </div>
          {ownerInvitation && (
            <p className="form-success" role="status">
              Owner activation link: <a href={ownerInvitation}>{ownerInvitation}</a>
            </p>
          )}
          <button className="button button--primary" disabled={ownerBusy}>{ownerBusy ? "Creating invitation…" : "Create Owner invitation"}</button>
        </form>
      )}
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
