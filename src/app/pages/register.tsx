import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Clock } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { Brand } from "../shared";

export function RegisterPage() {
  const [fullName, setFullName] = useState("");
  const [username, setUsername] = useState("");
  const [phone, setPhone] = useState("");
  const [branchId, setBranchId] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const branchesQuery = useQuery({
    queryKey: ["signup-branches"],
    queryFn: async () => {
      if (!supabase) return [];
      const { data, error: rpcError } = await supabase.rpc("list_signup_branches");
      if (rpcError) throw rpcError;
      return data;
    },
  });

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    if (!branchId) {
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
    const authPayload = email.trim()
      ? supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { data: { signup_role: "branch_operator", requested_branch_id: branchId, full_name: fullName.trim(), username: normalizedUsername, phone: phone.trim() } },
        })
      : supabase.auth.signUp({
          phone: phone.trim(),
          password,
          options: { data: { signup_role: "branch_operator", requested_branch_id: branchId, full_name: fullName.trim(), username: normalizedUsername, phone: phone.trim() } },
        });
    const { data, error: signUpError } = await authPayload;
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
    // With an immediate session the auth listener routes to the approval screen; otherwise confirm the email first.
    if (!data.session) setDone(true);
  }

  return (
    <main className="setup-screen">
      <form className="setup-card" onSubmit={(event) => void handleSubmit(event)}>
        <Brand />
        <span className="eyebrow-label">BRANCH OPERATOR ACCESS</span>
        <h1>Request an account</h1>
        <p>Register for your branch. The Owner must verify and approve your account before you can use the system.</p>
        {done ? (
          <>
            <p className="form-success" role="status">Registration received. Confirm your email if asked, then sign in. You can use the system once the Owner approves you.</p>
            <Link className="button button--primary button--wide" to="/login">Back to sign in</Link>
          </>
        ) : (
          <>
            <div className="form-grid">
              <label className="field"><span>Full name</span><input required minLength={2} value={fullName} onChange={(event) => setFullName(event.target.value)} /></label>
              <label className="field"><span>Username</span><input required minLength={3} autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} /></label>
              <label className="field"><span>Phone number</span><input inputMode="tel" placeholder="+255…" required value={phone} onChange={(event) => setPhone(event.target.value)} /></label>
              <label className="field"><span>Branch</span>
                <select required value={branchId} onChange={(event) => setBranchId(event.target.value)}>
                  <option value="">Select branch…</option>
                  {(branchesQuery.data ?? []).map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
                </select>
              </label>
              <label className="field"><span>Email address (optional)</span><input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} /></label>
              <label className="field"><span>Password</span><input type="password" autoComplete="new-password" required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
            </div>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="button button--primary button--wide" disabled={busy}>{busy ? "Submitting…" : "Request access"} <ArrowRight size={17} /></button>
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
