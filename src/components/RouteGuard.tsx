// src/components/RouteGuard.tsx
// Wraps a route element. Blocks it for real — unlike the sidebar, which
// only hides the link, this stops direct URL navigation too.
import { Navigate } from "react-router-dom"; // STEP 36f
import { useStore } from "@/lib/store";
import { canAccessPage, resolveEffectiveRole, isApiClientPage, API_CLIENT_HOME, type PageKey } from "@/lib/permissions";
import { ShieldCheck, Loader2 } from "lucide-react";

export default function RouteGuard({ page, children }: { page: PageKey; children: JSX.Element }) {
  const user = useStore((s) => s.user);
  const authReady = useStore((s) => s.authReady);
  const role = resolveEffectiveRole(user);

  // FIX: while the real role is still being confirmed (e.g. right after
  // login, or on a slow/patchy connection before store.ts can bridge in a
  // cached role or hydrateFromSupabase() can confirm one), show a neutral
  // loading state instead of either granting early access or flashing
  // "Access denied" at someone who may well turn out to be authorized a
  // moment later. authReady is set by store.ts once there's a role worth
  // trusting — either freshly confirmed or safely bridged from a returning
  // session — see setAuthUser() and hydrateFromSupabase() in store.ts.
  if (!authReady) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-3 text-muted-foreground">
        <Loader2 className="h-8 w-8 animate-spin opacity-50" />
        <p className="text-sm">Checking access…</p>
      </div>
    );
  }

  // STEP 36f: a page this role may open, but an API client's people do not
  // see (e.g. Suppliers, AI Forecast): go to their home page instead
  const isApiClient = user?.isApiClient === true;
  if (isApiClient && canAccessPage(role, page) && !canAccessPage(role, page, true)) {
    return <Navigate to={API_CLIENT_HOME} replace />;
  }

  if (!canAccessPage(role, page, isApiClient)) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-3 text-muted-foreground">
        <ShieldCheck className="h-12 w-12 opacity-30" />
        <p className="text-lg font-medium">Access denied</p>
        <p className="text-sm">
          Your role doesn't have access to this page. Contact your pharmacy Owner if you believe this is a mistake.
        </p>
      </div>
    );
  }
  return children;
}

// STEP 36f: for pages every role may open (Dashboard, Sales History), which
// have no RouteGuard: an API client's people are sent to their home page.
// For every other pharmacy this renders the page exactly as before (it does
// not wait for the role check).
export function ApiClientPageGate({ page, children }: { page: PageKey; children: JSX.Element }) {
  const isApiClient = useStore((s) => s.user?.isApiClient === true);
  if (isApiClient && !isApiClientPage(page)) return <Navigate to={API_CLIENT_HOME} replace />;
  return children;
}
