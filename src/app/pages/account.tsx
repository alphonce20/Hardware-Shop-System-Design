import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { PageIntro, publicError } from "../shared";
import { supabase } from "../../lib/supabase";
import { useWorkspace } from "../workspace-context";

export function AccountPage() {
  const { profile, branches, refreshProfile } = useWorkspace();
  const [fullName, setFullName] = useState(profile.full_name);
  const [username, setUsername] = useState(profile.username ?? profile.normalized_username ?? "");
  const [phone, setPhone] = useState(profile.phone ?? "");
  const [email, setEmail] = useState(profile.email ?? "");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [emailMessage, setEmailMessage] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);

  const saveProfile = useMutation({
    mutationFn: async () => {
      if (!supabase) throw new Error("Backend unavailable");
      const { error: rpcError } = await supabase.rpc("update_my_profile", {
        p_full_name: fullName,
        p_username: username,
        p_phone: phone.trim() || null,
      });
      if (rpcError) throw rpcError;
      await refreshProfile();
    },
    onSuccess: () => { setError(null); setMessage("Your details were saved."); },
    onError: (reason) => { setMessage(null); setError(publicError(reason, "Your details could not be saved. Check your connection and try again.")); },
  });

  const changeEmail = useMutation({
    mutationFn: async () => {
      if (!supabase) throw new Error("Backend unavailable");
      const { error: authError } = await supabase.auth.updateUser({ email: email.trim() });
      if (authError) throw authError;
    },
    onSuccess: () => { setEmailError(null); setEmailMessage("Check your inbox to confirm the new email address. Until you confirm it, keep signing in with your current email."); },
    onError: () => { setEmailMessage(null); setEmailError("The email address could not be changed. Check it and try again."); },
  });

  function submitProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    setError(null);
    saveProfile.mutate();
  }

  function submitEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setEmailMessage(null);
    setEmailError(null);
    changeEmail.mutate();
  }

  const branchName = branches.find((branch) => branch.id === profile.branch_id)?.name;
  const emailChanged = email.trim().toLowerCase() !== (profile.email ?? "").toLowerCase();

  return (
    <>
      <PageIntro eyebrow="MY ACCOUNT" title="Personal information" description="Update the details linked to your own sign-in. Role and branch are managed by the Owner." />
      <form className="surface-card product-form" onSubmit={submitProfile}>
        <div className="surface-heading"><div><h2>Profile</h2><p>{profile.role === "owner" ? "Owner" : `Branch operator${branchName ? ` · ${branchName}` : ""}`}</p></div></div>
        <div className="form-grid form-grid--three">
          <label className="field"><span>Full name</span><input required minLength={2} value={fullName} onChange={(event) => setFullName(event.target.value)} /></label>
          <label className="field"><span>Username</span><input required minLength={3} autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} /></label>
          <label className="field"><span>Phone number</span><input inputMode="tel" placeholder="+255…" autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} /></label>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        {message && <p className="form-success" role="status">{message}</p>}
        <button className="button button--primary" disabled={saveProfile.isPending}>{saveProfile.isPending ? "Saving…" : "Save changes"}</button>
      </form>
      <form className="surface-card product-form" onSubmit={submitEmail}>
        <div className="surface-heading"><div><h2>Sign-in email</h2><p>A confirmation link is sent before the new address replaces the current one.</p></div></div>
        <div className="form-grid">
          <label className="field"><span>Email address</span><input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} /></label>
        </div>
        {emailError && <p className="form-error" role="alert">{emailError}</p>}
        {emailMessage && <p className="form-success" role="status">{emailMessage}</p>}
        <button className="button" disabled={changeEmail.isPending || !emailChanged}>{changeEmail.isPending ? "Sending…" : "Change email"}</button>
      </form>
    </>
  );
}
