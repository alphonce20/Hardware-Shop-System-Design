import {
  type FormEvent,
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowRight,
  Bell,
  Building2,
  Check,
  ChevronDown,
  CircleDollarSign,
  ClipboardList,
  Eye,
  EyeOff,
  LogOut,
  Menu,
  PackagePlus,
  ShieldCheck,
  ShoppingCart,
  Store,
  Truck,
  UserCheck,
  Users,
  Warehouse,
  X,
} from "lucide-react";
import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BrowserRouter,
  Link,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import type { Branch, Profile } from "../lib/database.types";
import { initializeSupabase, isSupabaseConfigured, supabase } from "../lib/supabase";
import { monitorInactivity, remainingInactivityTime, sessionActivityKey } from "../lib/session-inactivity";
import { Brand, LoadingScreen, publicError } from "./shared";
import type { WorkspaceContext } from "./workspace-context";
import { DashboardPage } from "./pages/dashboard";
import { PosPage } from "./pages/pos";
import { SalesPage } from "./pages/sales";
import { ProductsPage } from "./pages/products";
import { InventoryPage } from "./pages/inventory";
import { CustomersPage } from "./pages/customers";
import { AlertsPage } from "./pages/alerts";
import { SuppliersPage } from "./pages/suppliers";
import { TeamPage } from "./pages/team";
import { AccountPage } from "./pages/account";
import { useStockLevels } from "./stock-levels";
import { PreferenceControls, PreferencesProvider } from "./preferences";
import { PendingApprovalScreen, RegisterPage } from "./pages/register";

const PROFILE_COLUMNS = "id, organization_id, full_name, username, normalized_username, email, phone, role, branch_id, is_active, approval_status";

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: true } },
});

const navItems: Array<{ to: string; label: string; icon: typeof Users; ownerOnly?: boolean }> = [
  { to: "/dashboard", label: "Dashboard", icon: CircleDollarSign },
  { to: "/pos", label: "Point of sale", icon: ShoppingCart },
  { to: "/sales", label: "Sales history", icon: ClipboardList },
  { to: "/products", label: "Products & prices", icon: PackagePlus },
  { to: "/inventory", label: "Inventory", icon: Warehouse },
  { to: "/alerts", label: "Stock alerts", icon: Bell },
  { to: "/customers", label: "Customers & Madeni", icon: Users },
  { to: "/suppliers", label: "Suppliers & purchases", icon: Truck, ownerOnly: true },
  { to: "/team", label: "Team & approvals", icon: UserCheck, ownerOnly: true },
];

interface AuthState {
  session: import("@supabase/supabase-js").Session | null;
  profile: Profile | null;
  loading: boolean;
  profileLoading: boolean;
  profileError: string | null;
  authNotice: string | null;
  acceptSession: (session: NonNullable<AuthState["session"]>) => void;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
}

function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<AuthState["session"]>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const expiring = useRef(false);

  function expireSession(reason: "inactive" | "error") {
    const client = supabase;
    if (!client || expiring.current) return;
    expiring.current = true;
    setLoading(true);
    setSession(null);
    setProfile(null);
    queryClient.clear();
    setAuthNotice(reason === "inactive"
      ? "Your session expired after one hour of inactivity. Please sign in again."
      : "Your session could not be checked. Please sign in again.");
    // Supabase auth callbacks must not await another auth operation.
    setTimeout(() => {
      void client.auth.signOut({ scope: "local" }).then(({ error }) => {
        if (error) {
          console.error("Could not revoke the inactive session:", error);
          setAuthNotice("Your session was locked, but sign out failed. Check your connection and sign in again.");
        }
      }).catch((error: unknown) => {
        console.error("Could not revoke the inactive session:", error);
        setAuthNotice("Your session was locked, but sign out failed. Check your connection and sign in again.");
      }).finally(() => {
        expiring.current = false;
        setLoading(false);
      });
    }, 0);
  }

  function applySession(nextSession: AuthState["session"]) {
    if (expiring.current) return;
    if (nextSession) {
      try {
        const key = sessionActivityKey(nextSession.access_token);
        if (remainingInactivityTime(localStorage, key) === 0) {
          expireSession("inactive");
          return;
        }
      } catch (error) {
        console.error("Could not check session inactivity:", error);
        expireSession("error");
        return;
      }
    }
    if (nextSession && nextSession.user.id !== session?.user.id) setProfileLoading(true);
    setSession(nextSession);
    if (!nextSession) {
      setProfile(null);
      queryClient.clear();
    }
  }

  useEffect(() => {
    const client = supabase;
    if (!client || !session) return;
    const { data: authListener } = client.auth.onAuthStateChange((_event, nextSession) => {
      applySession(nextSession);
      if (!nextSession) {
        setProfileError(null);
      }
    });

    return () => {
      authListener.subscription.unsubscribe();
    };
  }, [Boolean(session)]);

  const activityKey = session ? sessionActivityKey(session.access_token) : null;
  useEffect(() => {
    if (!activityKey) return;
    return monitorInactivity(activityKey, () => expireSession("inactive"), (error) => {
      console.error("Could not monitor session inactivity:", error);
      expireSession("error");
    });
  }, [activityKey]);

  useEffect(() => {
    const client = supabase;
    if (!client || !session?.user.id) {
      setProfile(null);
      setProfileLoading(false);
      return;
    }

    let active = true;
    setProfileLoading(true);
    setProfileError(null);
    client
      .from("profiles")
      .select(PROFILE_COLUMNS)
      .eq("id", session.user.id)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          setProfileError("Your account could not be verified. Check your connection or contact the Owner.");
          setProfile(null);
        } else {
          setProfile(data);
          if (data && !data.is_active && data.approval_status !== "pending") {
            void client.auth.signOut();
            setProfileError(data.approval_status === "rejected" ? "This registration was declined by the Owner." : "This account is inactive. Contact the Owner for access.");
          }
        }
        setProfileLoading(false);
      });

    return () => {
      active = false;
    };
  }, [session?.user.id]);

  const value = useMemo<AuthState>(
    () => ({
      session,
      profile,
      loading,
      profileLoading,
      profileError,
      authNotice,
      acceptSession: applySession,
      refreshProfile: async () => {
        if (!supabase || !session?.user.id) return;
        const { data, error } = await supabase.from("profiles").select(PROFILE_COLUMNS).eq("id", session.user.id).maybeSingle();
        if (error) throw error;
        if (data) setProfile(data);
      },
      signOut: async () => {
        if (!supabase) return;
        const { error } = await supabase.auth.signOut();
        if (error) throw error;
        setAuthNotice(null);
      },
    }),
    [session, profile, loading, profileLoading, profileError, authNotice],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      {!isSupabaseConfigured ? (
        <ConfigurationNotice />
      ) : (
        <BrowserRouter>
          <AuthProvider>
            <Routes>
              <Route path="/login" element={<GuestRoute><LoginPage /></GuestRoute>} />
              <Route path="/register" element={<GuestRoute><RegistrationRoute /></GuestRoute>} />
              <Route path="/setup" element={<SessionRoute><InitialSetupPage /></SessionRoute>} />
              <Route element={<ProfileRoute />}>
                <Route element={<WorkspaceLayout />}>
                  <Route path="/dashboard" element={<DashboardPage />} />
                  <Route path="/pos" element={<PosPage />} />
                  <Route path="/sales" element={<SalesPage />} />
                  <Route path="/products" element={<ProductsPage />} />
                  <Route path="/inventory" element={<InventoryPage />} />
                  <Route path="/alerts" element={<AlertsPage />} />
                  <Route path="/customers" element={<CustomersPage />} />
                  <Route path="/suppliers" element={<OwnerOnly><SuppliersPage /></OwnerOnly>} />
                  <Route path="/team" element={<OwnerOnly><TeamPage /></OwnerOnly>} />
                  <Route path="/account" element={<AccountPage />} />
                </Route>
              </Route>
              <Route path="*" element={<RootRedirect />} />
            </Routes>
          </AuthProvider>
        </BrowserRouter>
      )}
    </QueryClientProvider>
  );
}

function ConfigurationNotice() {
  return (
    <main className="setup-screen">
      <section className="setup-card">
        <Brand />
        <span className="eyebrow-label">BACKEND SETUP REQUIRED</span>
        <h1>Connect your Supabase project</h1>
        <p>
          This workspace reads and writes live business records. Add the public project URL and publishable key to
          your local environment before signing in. No sample transactions or balances are loaded.
        </p>
        <pre>VITE_SUPABASE_URL=https://your-project.supabase.co{"\n"}VITE_SUPABASE_PUBLISHABLE_KEY=...</pre>
        <p className="setup-note">
          Apply all migrations in <code>supabase/migrations</code> and create the first Owner account in Supabase
          Auth before enabling operator registration.
        </p>
      </section>
    </main>
  );
}

function GuestRoute({ children }: { children: React.ReactNode }) {
  const { session, profile, loading, profileLoading } = useAuth();
  if (loading || (session && profileLoading)) return <LoadingScreen />;
  if (session) return <Navigate to={profile ? "/dashboard" : "/setup"} replace />;
  return <>{children}</>;
}

function RegistrationRoute() {
  const { acceptSession } = useAuth();
  return <RegisterPage onSignedIn={acceptSession} />;
}

function SessionRoute({ children }: { children: React.ReactNode }) {
  const { session, loading, profileLoading, profile } = useAuth();
  if (loading || (session && profileLoading)) return <LoadingScreen />;
  if (!session) return <Navigate to="/login" replace />;
  if (profile) return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}

function ProfileRoute() {
  const { session, profile, loading, profileLoading, profileError, signOut } = useAuth();
  const location = useLocation();
  if (loading || profileLoading) return <LoadingScreen />;
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (profileError && !profile) {
    return <AccessError message={profileError} />;
  }
  if (!profile) return <Navigate to="/setup" replace />;
  if (!profile.is_active) return <PendingApprovalScreen name={profile.full_name} onSignOut={() => void signOut()} />;
  return <Outlet />;
}

function OwnerOnly({ children }: { children: React.ReactNode }) {
  const { profile } = useAuth();
  return profile?.role === "owner" ? <>{children}</> : <Navigate to="/dashboard" replace />;
}

function RootRedirect() {
  const { session, profile, loading, profileLoading } = useAuth();
  if (loading || profileLoading) return <LoadingScreen />;
  if (!session) return <Navigate to="/login" replace />;
  return <Navigate to={profile ? "/dashboard" : "/setup"} replace />;
}

function AccessError({ message }: { message: string }) {
  const { signOut } = useAuth();
  const [error, setError] = useState<string | null>(null);
  return (
    <main className="setup-screen">
      <section className="setup-card">
        <Brand />
        <span className="eyebrow-label">ACCESS CHECK</span>
        <h1>We could not verify your account</h1>
        <p role="alert">{message}</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="button button--primary" onClick={() => void signOut().catch(() => setError("Sign out failed. Please reload and try again."))}>
          Return to sign in
        </button>
      </section>
    </main>
  );
}

function LoginPage() {
  const { authNotice, acceptSession } = useAuth();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const loginIdentifier = identifier.trim();
    if (!loginIdentifier || !password) {
      setError("Enter your email, username or phone number and password.");
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const client = initializeSupabase();
      let authIdentifier = loginIdentifier;
      let identifierType: "email" | "phone" = loginIdentifier.startsWith("+") ? "phone" : "email";

      if (!loginIdentifier.includes("@") && !loginIdentifier.startsWith("+")) {
        const { data, error: resolveError } = await client.rpc("resolve_login_identifier", { p_identifier: loginIdentifier });
        if (resolveError) {
          setError("Sign-in could not be verified. Check your connection and try again.");
          return;
        }
        const resolved = Array.isArray(data) ? data[0] : null;
        if (!resolved) {
          setError("The email, username or password is incorrect.");
          return;
        }
        authIdentifier = String(resolved.identifier);
        identifierType = resolved.identifier_type === "phone" ? "phone" : "email";
      }

      const authResult = identifierType === "phone"
        ? await client.auth.signInWithPassword({ phone: authIdentifier, password })
        : await client.auth.signInWithPassword({ email: authIdentifier, password });
      const signInError = authResult.error;
      if (signInError) {
        const msg = signInError.message.toLowerCase();
        setError(signInError.status === 429 || msg.includes("rate limit")
          ? "Too many sign-in attempts. Wait a few minutes before trying again."
          : signInError.code === "email_not_confirmed"
            ? "This email is not confirmed yet. Confirm it from your inbox, or ask the Owner to approve your account."
            : signInError.status === 400 || signInError.status === 401
            ? "The email, username or password is incorrect."
            : "Sign-in service is unavailable. Check your connection and Supabase project status, then try again.");
        return;
      }
      if (!authResult.data.session) {
        setError("Sign-in did not return a session. Please try again.");
        return;
      }
      acceptSession(authResult.data.session);
    } catch (reason) {
      console.error("Sign-in failed:", reason);
      setError("Sign-in service is unavailable. Check your connection and Supabase project status, then try again.");
    } finally {
      setBusy(false);
    }
  }

  async function sendReset() {
    if (!identifier.trim()) {
      setError("Enter your account email or username first.");
      return;
    }
    setError(null);
    const client = initializeSupabase();
    let resetEmail = identifier.trim();
    if (!resetEmail.includes("@")) {
      const { data } = await client.rpc("resolve_login_identifier", { p_identifier: resetEmail });
      const resolved = Array.isArray(data) ? data[0] : null;
      if (!resolved || resolved.identifier_type !== "email") {
        setError("Ask the Owner or administrator to help recover this account.");
        return;
      }
      resetEmail = String(resolved.identifier);
    }
    const { error: resetError } = await client.auth.resetPasswordForEmail(resetEmail);
    if (resetError) setError("Password reset could not be sent. Ask the Owner to reset your access.");
    else setMessage("If the account is eligible, password-reset instructions have been sent.");
  }

  return (
    <main className="auth-page">
      <div className="auth-aside">
        <Brand />
        <div className="auth-aside-copy">
          <span className="eyebrow-label">ONE BUSINESS. ONE CLEAR VIEW.</span>
          <h1>Every branch,<br /><em>in control.</em></h1>
          <p>Sales, stock, customer accounts and daily branch operations in one secure workspace.</p>
          <div className="auth-points">
            <span><Check size={16} /> Track hardware stock and spot low inventory</span>
            <span><Check size={16} /> Record sales and monitor daily trade</span>
            <span><Check size={16} /> Follow customer balances and repayments</span>
          </div>
        </div>
        <small className="auth-aside-footer">Made for Tanzanian hardware businesses</small>
      </div>
      <section className="auth-form-wrap">
        <form className="auth-card" onSubmit={(event) => void handleSubmit(event)}>
          <span className="eyebrow-label">SECURE WORKSPACE</span>
          <h2>Sign in</h2>
          <p>Sign in with your email, username or registered phone number.</p>
          {authNotice && <p className="form-error" role="alert">{authNotice}</p>}
          <label className="field">
            <span>Email, username or phone</span>
            <input autoComplete="username" required value={identifier} onChange={(event) => setIdentifier(event.target.value)} />
          </label>
          <label className="field password-field">
            <span>Password</span>
            <span className="password-control">
              <input autoComplete="current-password" type={showPassword ? "text" : "password"} required value={password} onChange={(event) => setPassword(event.target.value)} />
              <button type="button" onClick={() => setShowPassword((visible) => !visible)} aria-label={showPassword ? "Hide password" : "Show password"}>
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </span>
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
          {message && <p className="form-success" role="status">{message}</p>}
          <button className="button button--primary button--wide" disabled={busy}>
            {busy ? "Signing in…" : "Sign in securely"} <ArrowRight size={17} />
          </button>
          <button className="text-action" type="button" onClick={() => void sendReset()}>Forgot your password?</button>
          <Link className="text-action" to="/register">New branch operator? Request access</Link>
        </form>
      </section>
    </main>
  );
}

function InitialSetupPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [ownerName, setOwnerName] = useState("");
  const [organization, setOrganization] = useState("");
  const [phone, setPhone] = useState("");
  const [branches, setBranches] = useState(["", "", ""]);
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: async () => {
      if (!supabase) throw new Error("Configuration is missing.");
      const { error: setupError } = await supabase.rpc("bootstrap_organization", {
        p_name: organization.trim(),
        p_phone: phone.trim(),
        p_branch_names: branches.map((branch) => branch.trim()),
        p_owner_name: ownerName.trim(),
      });
      if (setupError) throw setupError;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries();
      navigate("/dashboard", { replace: true });
    },
    onError: (reason) => setError(publicError(reason, "Setup could not be completed. Confirm this is the first Owner account and try again.")),
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    mutation.mutate();
  }

  return (
    <main className="setup-screen">
      <form className="setup-card setup-card--wide" onSubmit={handleSubmit}>
        <Brand />
        <span className="eyebrow-label">FIRST-TIME CONFIGURATION</span>
        <h1>Set up your business</h1>
        <p>Configure the organization and its initial three branches. Your Owner account is already authenticated.</p>
        <div className="form-grid">
          <label className="field"><span>Owner full name</span><input required value={ownerName} onChange={(event) => setOwnerName(event.target.value)} /></label>
          <label className="field"><span>Business name</span><input required value={organization} onChange={(event) => setOrganization(event.target.value)} /></label>
          <label className="field"><span>Business phone</span><input inputMode="tel" placeholder="+255…" value={phone} onChange={(event) => setPhone(event.target.value)} /></label>
          {branches.map((branch, index) => (
            <label className="field" key={index}>
              <span>Branch {index + 1}</span>
              <input required value={branch} onChange={(event) => setBranches((current) => current.map((name, itemIndex) => itemIndex === index ? event.target.value : name))} />
            </label>
          ))}
        </div>
        <p className="setup-note">The central warehouse is created as an inventory location, not as a branch.</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="button button--primary button--wide" disabled={mutation.isPending}>
          {mutation.isPending ? "Creating workspace…" : "Create secure workspace"} <ArrowRight size={17} />
        </button>
      </form>
    </main>
  );
}

function WorkspaceLayout() {
  const { profile, signOut, refreshProfile } = useAuth();
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const branchQuery = useQuery({
    queryKey: ["branches"],
    queryFn: async () => {
      if (!supabase) return [];
      const { data, error } = await supabase.from("branches").select("id, organization_id, name, is_active").eq("is_active", true).order("name");
      if (error) throw error;
      return data;
    },
  });
  const stockLevels = useStockLevels();
  const alertCount = (stockLevels.data ?? []).filter((level) => level.status !== "ok").length;
  const branches = branchQuery.data ?? [];
  const title = location.pathname === "/account" ? "My account" : navItems.find((item) => item.to === location.pathname)?.label ?? "Workspace";

  if (!profile) return <LoadingScreen />;

  return (
    <div className="workspace-shell">
      {mobileMenuOpen && <button className="sidebar-backdrop" onClick={() => setMobileMenuOpen(false)} aria-label="Close navigation" />}
      <aside className={`workspace-sidebar ${mobileMenuOpen ? "is-open" : ""}`}>
        <div className="sidebar-brand">
          <Brand compact />
          <button className="mobile-close" onClick={() => setMobileMenuOpen(false)} aria-label="Close menu"><X size={19} /></button>
        </div>
        <div className="workspace-identity">
          <span className="workspace-identity-icon"><Store size={17} /></span>
          <span><small>WORKSPACE</small><strong>{profile.role === "owner" ? "Owner / Manager" : "Branch operator"}</strong></span>
        </div>
        <p className="nav-section">OPERATIONS</p>
        <nav className="workspace-nav">
          {navItems.filter((item) => !item.ownerOnly || profile.role === "owner").map(({ to, label, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              className={`workspace-nav-link ${location.pathname === to ? "active" : ""}`}
              onClick={() => setMobileMenuOpen(false)}
            >
              <Icon size={18} strokeWidth={1.9} /><span>{label}</span>{to === "/alerts" && alertCount > 0 && <b className="nav-badge" aria-label={`${alertCount} stock alerts`}>{alertCount}</b>}
            </Link>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="access-note"><ShieldCheck size={17} /><span><b>Protected access</b><small>{profile.role === "owner" ? "Owner controls enabled" : "Branch-scoped workspace"}</small></span></div>
          <button className="signout-button" onClick={() => void signOut().catch(() => setSignOutError("Could not sign out. Check your connection and retry."))}>
            <LogOut size={17} /> Sign out
          </button>
          {signOutError && <p className="form-error" role="alert">{signOutError}</p>}
        </div>
      </aside>

      <div className="workspace-main">
        <header className="workspace-topbar">
          <button className="menu-toggle" onClick={() => setMobileMenuOpen(true)} aria-label="Open navigation"><Menu size={20} /></button>
          <div className="topbar-title"><span>HARDWARE SHOP SYSTEM</span><strong>{title}</strong></div>
          <div className="topbar-right">
            <PreferenceControls />
            {profile.role === "owner" ? (
              <label className="branch-filter"><Building2 size={16} />
                <select value={selectedBranchId ?? ""} onChange={(event) => setSelectedBranchId(event.target.value || null)} aria-label="Filter by branch">
                  <option value="">All branches</option>
                  {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
                </select>
                <ChevronDown size={14} />
              </label>
            ) : (
              <span className="operator-branch"><Building2 size={15} />{branches.find((branch) => branch.id === profile.branch_id)?.name ?? "Assigned branch"}</span>
            )}
            <Link className="user-chip" to="/account" aria-label="Edit my account"><span>{profile.full_name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}</span><div><b>{profile.full_name}</b><small>{profile.role === "owner" ? "Owner" : "Branch operator"}</small></div></Link>
          </div>
        </header>
        <main className="workspace-content">
          <Outlet context={{
            profile,
            branches,
            selectedBranchId: profile.role === "owner" ? selectedBranchId : profile.branch_id,
            setSelectedBranchId,
            refreshProfile,
          } satisfies WorkspaceContext} />
        </main>
      </div>
    </div>
  );
}


export default function AppRoot() {
  return (
    <PreferencesProvider>
      <App />
      <PreferenceControls floating />
    </PreferencesProvider>
  );
}
