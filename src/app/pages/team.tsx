import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, UserCheck, X } from "lucide-react";
import type { OperatorDecision, Profile } from "../../lib/database.types";
import { createIsolatedSupabaseClient, supabase } from "../../lib/supabase";
import { EmptyState, PageIntro, QueryError, publicError } from "../shared";
import { useWorkspace } from "../workspace-context";

type Member = Profile;

export function TeamPage() {
  const { branches, profile } = useWorkspace();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [showOwnerForm, setShowOwnerForm] = useState(false);
  const [ownerName, setOwnerName] = useState("");
  const [ownerUsername, setOwnerUsername] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [ownerPassword, setOwnerPassword] = useState("");
  const [ownerInvitation, setOwnerInvitation] = useState<{ token: string; name: string; username: string; email: string } | null>(null);
  const [ownerMessage, setOwnerMessage] = useState<string | null>(null);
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
          <button className="button button--primary" type="button" onClick={() => { setShowOwnerForm((open) => !open); setOwnerMessage(null); }}>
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
              if (!supabase) {
                setError("Backend unavailable. Check the Supabase configuration.");
                return;
              }
              setOwnerBusy(true);
              setError(null);
              setOwnerMessage(null);
              const normalizedUsername = ownerUsername.trim().toLowerCase().replace(/[^a-z0-9._-]/g, "");
              const name = ownerName.trim();
              const email = ownerEmail.trim().toLowerCase();
              if (name.length < 2 || !email || normalizedUsername.length < 3 || ownerPassword.length < 8) {
                setOwnerBusy(false);
                setError("Enter the Owner's name, email, username and a password of at least 8 characters.");
                return;
              }
              try {
                let invitation = ownerInvitation;
                if (!invitation || invitation.name !== name || invitation.username !== normalizedUsername || invitation.email !== email) {
                  const { data, error: invitationError } = await supabase.rpc("create_owner_invitation", {
                    p_full_name: name,
                    p_username: normalizedUsername,
                    p_email: email,
                  });
                  if (invitationError) throw invitationError;
                  const created = Array.isArray(data) ? data[0] : null;
                  if (!created) throw new Error("The invitation was not created.");
                  invitation = { token: created.activation_token, name, username: normalizedUsername, email };
                  setOwnerInvitation(invitation);
                }

                const isolated = createIsolatedSupabaseClient();
                const { error: signUpError } = await isolated.auth.signUp({
                  email,
                  password: ownerPassword,
                  options: { data: { signup_role: "owner", invitation_token: invitation.token, full_name: name, username: normalizedUsername } },
                });
                const { data: signIn, error: signInError } = await isolated.auth.signInWithPassword({ email, password: ownerPassword });
                if (signInError || !signIn.user) throw signUpError ?? signInError ?? new Error("Sign-in could not be verified.");
                const { data: member, error: memberError } = await supabase.from("profiles")
                  .select("id")
                  .eq("id", signIn.user.id)
                  .eq("organization_id", profile.organization_id)
                  .eq("role", "owner")
                  .eq("is_active", true)
                  .eq("approval_status", "approved")
                  .maybeSingle();
                if (memberError) throw memberError;
                if (!member) throw new Error("The new account is not an active Owner in this organization.");
                setOwnerInvitation(null);
                setOwnerName("");
                setOwnerUsername("");
                setOwnerEmail("");
                setOwnerPassword("");
                setOwnerMessage("Owner account created and sign-in verified.");
                await queryClient.invalidateQueries({ queryKey: ["team"] });
              } catch (reason) {
                console.error("Owner account creation could not be verified:", reason);
                setError(publicError(reason, "Owner creation or sign-in could not be verified. Check the team list before retrying, and confirm the latest database migration is applied."));
              } finally {
                setOwnerBusy(false);
              }
            })();
          }}
        >
          <div className="surface-heading">
            <div><h2>Create another Owner</h2><p>Create a separate login for this company and share the password securely.</p></div>
            <button type="button" className="icon-button" onClick={() => setShowOwnerForm(false)} aria-label="Close"><X size={17} /></button>
          </div>
          <div className="form-grid form-grid--three">
            <label className="field"><span>Full name</span><input disabled={ownerBusy} required value={ownerName} onChange={(event) => setOwnerName(event.target.value)} /></label>
            <label className="field"><span>Username</span><input disabled={ownerBusy} required value={ownerUsername} onChange={(event) => setOwnerUsername(event.target.value)} /></label>
            <label className="field"><span>Email address</span><input disabled={ownerBusy} required type="email" value={ownerEmail} onChange={(event) => setOwnerEmail(event.target.value)} /></label>
            <label className="field"><span>Password</span><input disabled={ownerBusy} required type="password" autoComplete="new-password" minLength={8} value={ownerPassword} onChange={(event) => setOwnerPassword(event.target.value)} /></label>
          </div>
          {ownerMessage && <p className="form-success" role="status">{ownerMessage}</p>}
          <button className="button button--primary" disabled={ownerBusy}>{ownerBusy ? "Creating Owner…" : "Create Owner"}</button>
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
