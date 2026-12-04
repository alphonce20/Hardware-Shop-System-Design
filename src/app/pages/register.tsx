import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Clock } from "lucide-react";
import type { Session } from "@supabase/supabase-js";
import { initializeSupabase } from "../../lib/supabase";
import { Brand } from "../shared";

export function RegisterPage({ onSignedIn }: { onSignedIn: (session: Session) => void }) {
  const [searchParams] = useSearchParams();
  const ownerInvitation = searchParams.get("owner_invitation");
  const invitedEmail = searchParams.get("email") ?? "";
  const [fullName, setFullName] = useState("");
  const [username, setUsername] = useState("");
  const [branchId, setBranchId] = useState("");
  const [email, setEmail] = useState(invitedEmail);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const branchesQuery = useQuery({
    queryKey: ["signup-branches"],
    queryFn: async () => {
      const { data, error: rpcError } = await initializeSupabase().rpc("list_signup_branches");
      if (rpcError) throw rpcError;
      return data;
    },
  });

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ownerInvitation && !branchId) {
      setError("Choose the branch you will work in.");
      return;
    }
    if (password.length < 8) {
      setError("Use a password of at least 8 characters.");
      return;
    }
    setBusy(true);
    setError(null);
    const normalizedUsername = username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, "");
    if (normalizedUsername.length < 3) {
      setBusy(false);
      setError("Use a username with at least 3 letters or numbers.");
      return;
    }
    if (!email.trim()) {
      setBusy(false);
      setError("A valid email address is required.");
      return;
    }
    const { data, error: signUpError } = await initializeSupabase().auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: ownerInvitation
          ? { signup_role: "owner", invitation_token: ownerInvitation, full_name: fullName.trim(), username: normalizedUsername }
          : { signup_role: "branch_operator", requested_branch_id: branchId, full_name: fullName.trim(), username: normalizedUsername },
      },
    });
    setBusy(false);
    if (signUpError) {
      const msg = signUpError.message.toLowerCase();
      setError(
        signUpError.status === 429 || msg.includes("rate limit")
          ? "Too many signup attempts. Please wait a few minutes and try again."
          : msg.includes("registered")
            ? "An account with this email already exists. Sign in instead."
            : `Registration failed: ${signUpError.message}`,
      );
      return;
    }
    if (data.session) onSignedIn(data.session);
    else setDone(true);
  }

  return (
    <main className="setup-screen">
      <form className="setup-card" onSubmit={(event) => void handleSubmit(event)}>
        <Brand />
        <span className="eyebrow-label">{ownerInvitation ? "OWNER INVITATION" : "BRANCH OPERATOR ACCESS"}</span>
        <h1>{ownerInvitation ? "Activate your Owner account" : "Request an account"}</h1>
        <p>{ownerInvitation
          ? "Create your independent Owner login. You will join the existing company workspace, not create another workspace."
          : "Register for your branch with your email. The Owner must verify and approve your account before you can use the system."}</p>
        {done ? (
          <>
            <p className="form-success" role="status">{ownerInvitation
              ? "Owner account created. Confirm your email if asked, then sign in to the shared workspace."
              : "Registration received. Confirm your email if asked, then sign in. You can use the system once the Owner approves you."}</p>
            <Link className="button button--primary button--wide" to="/login">Back to sign in</Link>
          </>
        ) : (
          <>
            <div className="form-grid">
              <label className="field"><span>Full name</span><input required minLength={2} value={fullName} onChange={(event) => setFullName(event.target.value)} /></label>
              <label className="field"><span>Username</span><input required minLength={3} autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} /></label>
              {!ownerInvitation && <label className="field"><span>Branch</span>
                <select required value={branchId} onChange={(event) => setBranchId(event.target.value)}>
                  <option value="">Select branch…</option>
                  {(branchesQuery.data ?? []).map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
                </select>
              </label>}
              <label className="field"><span>Email address</span><input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
              <label className="field"><span>Password</span><input type="password" autoComplete="new-password" required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
            </div>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="button button--primary button--wide" disabled={busy}>{busy ? "Submitting…" : ownerInvitation ? "Activate Owner account" : "Request access"} <ArrowRight size={17} /></button>
            <Link className="text-action" to="/login">Already approved? Sign in</Link>
          </>
        )}
      </form>
    </main>
  );
}

export function PendingApprovalScreen({ name, onSignOut }: { name: string; onSignOut: () => void }) {
  return (
    <main className="setup-screen">
      <section className="setup-card">
        <Brand />
        <span className="eyebrow-label"><Clock size={13} /> AWAITING OWNER APPROVAL</span>
        <h1>Thanks, {name.split(/\s+/)[0]}</h1>
        <p role="status">Your account is waiting for the Owner to verify it. You will be able to use the system as soon as it is approved. Sign in again later to check.</p>
        <button className="button button--primary" onClick={onSignOut}>Sign out</button>
      </section>
    </main>
  );
}
