import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ThemeProvider } from "next-themes";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes, Navigate, useNavigate } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import AppLayout from "@/components/layout/AppLayout";
import Login from "@/pages/Login";
import Landing from "@/pages/Landing";
import Dashboard from "@/pages/Dashboard";
import Inventory from "@/pages/Inventory";
import POS from "@/pages/POS";
import Reports from "@/pages/Reports";
import Audit from "@/pages/Audit";
import Poisons from "@/pages/Poisons";
import Suppliers from "@/pages/Suppliers";
import SalesHistory from "@/pages/SalesHistory";
import Settings from "@/pages/Settings";
import Forecast from "@/pages/Forecast";
import AdminDashboard from "@/pages/AdminDashboard";
import Transfers from "@/pages/Transfers"; // STEP 37e-2
import NotFound from "@/pages/NotFound";
import { store } from "@/lib/store";
import { supabase } from "@/integrations/supabase/client";
import type { Session } from "@supabase/supabase-js";
import { Loader2 } from "lucide-react";
import RouteGuard, { ApiClientPageGate } from "@/components/RouteGuard"; // STEP 36f: + ApiClientPageGate

const queryClient = new QueryClient();

// Handles magic link / invite redirects — Supabase appends #access_token=... to the URL
function AuthCallback() {
  const navigate = useNavigate();
  const [needsPassword, setNeedsPassword] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);

  // Supabase includes "type=recovery" in the redirect hash for a
  // password-reset link (an invite/magic-link redirect has no "type" param).
  // Checked directly via the URL hash — NOT via listening for Supabase's
  // PASSWORD_RECOVERY auth event — because that event can fire during the
  // Supabase client's own module-load initialization, before this
  // component's useEffect even runs, so a listener here could race and miss
  // it. A direct hash check has no such race.
  const isRecovery = window.location.hash.includes("type=recovery");

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      if (data.session) {
        store.setAuthUser({ id: data.session.user.id, email: data.session.user.email || "user" });

        // Links this auth user to whatever membership row was created for
        // their email when the Owner invited them. Without this, the
        // membership row sits forever with user_id = null and the invited
        // staff member never actually gets org access, even though they
        // can log in.
        const { error: claimErr } = await supabase.rpc("claim_membership_on_login");
        if (claimErr) {
          console.error("claim_membership_on_login failed:", claimErr.message);
          // Non-fatal on purpose — an Owner signing up fresh has nothing
          // to claim, this is expected to no-op for them.
        }

        // Check if user has no password set (invited via magic link)
        // Supabase sets identities with provider "email" for magic link users
        const identities = data.session.user.identities || [];
        const hasPassword = identities.some(i => i.provider === "email" && i.identity_data?.email_verified);
        const createdRecently = Date.now() - new Date(data.session.user.created_at).getTime() < 5 * 60 * 1000;
        if (isRecovery || createdRecently) {
          setNeedsPassword(true);
        } else {
          void store.hydrateFromSupabase();
          navigate("/dashboard", { replace: true });
        }
      } else {
        navigate("/login", { replace: true });
      }
    });
  }, [navigate]);

  const savePassword = async () => {
    if (password.length < 8) { toast.error("Password must be at least 8 characters"); return; }
    if (password !== confirm) { toast.error("Passwords don't match"); return; }
    setSaving(true);
    const { error } = await supabase.auth.updateUser({ password });
    if (error) {
      toast.error("Failed to set password: " + error.message);
      setSaving(false);
      return;
    }
    toast.success("Password set successfully — welcome to PharmaGuard NG!");
    void store.hydrateFromSupabase();
    navigate("/dashboard", { replace: true });
  };

  if (needsPassword) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <div className="w-full max-w-sm space-y-6">
          <div className="text-center space-y-2">
            <div className="flex justify-center">
              <div className="rounded-xl bg-primary/10 p-3">
                <svg className="h-8 w-8 text-primary" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                </svg>
              </div>
            </div>
            <h1 className="text-2xl font-bold">{isRecovery ? "Reset your password" : "Set your password"}</h1>
            <p className="text-sm text-muted-foreground">
              {isRecovery ? "Choose a new password for your PharmaGuard NG account" : "Create a password to secure your PharmaGuard NG account"}
            </p>
          </div>
          <div className="space-y-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">Password</label>
              <input
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="At least 8 characters"
                className="w-full rounded-md border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Confirm password</label>
              <input
                type="password"
                value={confirm}
                onChange={e => setConfirm(e.target.value)}
                placeholder="Repeat your password"
                className="w-full rounded-md border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                onKeyDown={e => e.key === "Enter" && savePassword()}
              />
            </div>
            <button
              onClick={savePassword}
              disabled={saving}
              className="w-full rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              {saving ? "Setting password…" : "Set password & continue →"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center flex-col gap-3">
      <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      <p className="text-sm text-muted-foreground">Signing you in…</p>
    </div>
  );
}

const SessionGate = ({ children }: { children: JSX.Element }) => {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  // Guards against hydrateFromSupabase() being triggered twice on the same
  // mount — getSession() and onAuthStateChange's SIGNED_IN both fire on
  // initial load, and previously both called hydrate independently. The
  // store's internal _hydrating lock only caught this by luck of timing,
  // not reliably (confirmed via console trace: sometimes both ran fully
  // back to back). This ref makes the dedupe explicit and deterministic.
  const hydratedRef = useRef(false);

  useEffect(() => {
    // Clean up any OAuth error fragments from URL
    if (window.location.hash.includes("error")) {
      window.history.replaceState(null, "", window.location.pathname);
    }

    const hydrateOnce = (u: { id: string; email: string }) => {
      store.setAuthUser(u);
      if (hydratedRef.current) return;
      hydratedRef.current = true;
      void store.hydrateFromSupabase();
    };

    // getSession handles the initial load + hydration — single source of truth on mount
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      if (data.session?.user) {
        hydrateOnce({ id: data.session.user.id, email: data.session.user.email || "user" });
      } else {
        setSession(null);
      }
    });

    // onAuthStateChange only handles subsequent changes (sign in, sign out, token refresh)
    // INITIAL_SESSION is skipped — already handled by getSession above
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === "INITIAL_SESSION") return;

      // Silent background token renewal — session is still the same user's
      // session, just a new access token. No need to re-run the full
      // 8-query hydrate for this; just keep session/auth state current.
      if (event === "TOKEN_REFRESHED") {
        setSession(s);
        if (s?.user) store.setAuthUser({ id: s.user.id, email: s.user.email || "user" });
        return;
      }

      setSession(s);
      if (s?.user) {
        hydrateOnce({ id: s.user.id, email: s.user.email || "user" });
      } else {
        hydratedRef.current = false; // allow re-hydration on a future sign-in
        store.setAuthUser(null);
      }
    });

    return () => sub.subscription.unsubscribe();
  }, []);

  if (session === undefined) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!session) return <Navigate to="/login" replace />;
  return children;
};

const App = () => (
  <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false}>
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route path="/login" element={<Login />} />
            <Route path="/auth/callback" element={<AuthCallback />} />
            <Route element={<SessionGate><AppLayout /></SessionGate>}>
              <Route path="/dashboard" element={<ApiClientPageGate page="dashboard"><Dashboard /></ApiClientPageGate>} /> {/* STEP 36f */}
              <Route path="/inventory" element={<Inventory />} />
              <Route path="/pos" element={<POS />} />
              <Route path="/sales" element={<ApiClientPageGate page="salesHistory"><SalesHistory /></ApiClientPageGate>} /> {/* STEP 36f */}
              <Route path="/suppliers" element={<RouteGuard page="suppliers"><Suppliers /></RouteGuard>} />
              <Route path="/reports" element={<RouteGuard page="reports"><Reports /></RouteGuard>} />
              <Route path="/forecast" element={<RouteGuard page="forecast"><Forecast /></RouteGuard>} />
              <Route path="/audit" element={<RouteGuard page="audit"><Audit /></RouteGuard>} />
              <Route path="/poisons" element={<Poisons />} />
              <Route path="/transfers" element={<RouteGuard page="transfers"><Transfers /></RouteGuard>} /> {/* STEP 37e-2 */}
              <Route path="/settings" element={<RouteGuard page="settings"><Settings /></RouteGuard>} />
              <Route path="/admin" element={<AdminDashboard />} />
            </Route>
            <Route path="*" element={<NotFound />} />
          </Routes>
        </BrowserRouter>
      </TooltipProvider>
    </QueryClientProvider>
  </ThemeProvider>
);

export default App;
