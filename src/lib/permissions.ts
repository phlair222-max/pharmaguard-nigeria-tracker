// src/lib/permissions.ts
// Single source of truth for which roles can access which pages.
// AppLayout.tsx uses this to decide what to show in the sidebar.
// RouteGuard.tsx uses this to actually block direct URL navigation.
// Change access rules HERE ONLY — never hardcode role checks elsewhere,
// or the sidebar and the real enforcement will drift out of sync again.

export type Role = "Owner" | "Pharmacist" | "Cashier";

export type PageKey =
  | "dashboard"
  | "inventory"
  | "pos"
  | "salesHistory"
  | "suppliers"
  | "reports"
  | "forecast"
  | "poisons"
  | "audit"
  | "settings"
  | "transfers"; // STEP 37e-2: stock transfers between branches

const ROLE_PAGE_ACCESS: Record<Role, PageKey[]> = {
  Owner: [
    "dashboard", "inventory", "pos", "salesHistory",
    "suppliers", "reports", "forecast", "poisons", "audit", "settings",
    "transfers", // STEP 37e-2
  ],
  Pharmacist: [
    "dashboard", "inventory", "pos", "salesHistory",
    "reports", "forecast", "poisons", "settings",
    "transfers", // STEP 37e-2: sends from and receives into the branches they work in
    // deliberately excluded: suppliers, audit
  ],
  Cashier: [
    "dashboard", "inventory", "pos", "salesHistory", "poisons",
    // Poisons Register stays visible — legally required for controlled-drug dispensing
    // STEP 37e-2: no Transfers (only the Owner and Pharmacists send or receive stock)
  ],
};

// STEP 36f: an API client (a pharmacy that uses PharmaGuard through the API:
// organizations.is_api_client) sees only these pages, whatever the role:
// the till, the product list (view only), the Poisons Register, Reports, the
// Audit Trail (Owner only, as everywhere) and Settings. Dashboard, Sales
// History, Suppliers and AI Forecast are not shown to them. Its people land
// on API_CLIENT_HOME instead of the Dashboard.
const API_CLIENT_PAGES: PageKey[] = ["pos", "inventory", "poisons", "reports", "audit", "settings"];
export const API_CLIENT_HOME = "/pos";

export function isApiClientPage(page: PageKey): boolean {
  return API_CLIENT_PAGES.includes(page);
}

export function canAccessPage(role: Role | null | undefined, page: PageKey, isApiClient = false): boolean {
  if (!role) return false;
  if (!(ROLE_PAGE_ACCESS[role]?.includes(page) ?? false)) return false;
  return !isApiClient || isApiClientPage(page); // STEP 36f
}

// Legacy accounts (pre-multi-tenant) may have user.role === "Admin" with no
// memberRole set at all — treat those as Owner-equivalent everywhere.
export function resolveEffectiveRole(user: { memberRole?: string | null; role?: string | null } | null | undefined): Role | null {
  if (!user) return null;
  if (user.memberRole) return user.memberRole as Role;
  if (user.role === "Admin") return "Owner";
  return null;
}

// STEP 14b-2: who may see cost prices, profit and margins. This must match
// the database rule (get_sale_margins() and products_safe_view): the Owner,
// or a Pharmacist with margin access. Cashiers never. The database enforces
// it; this only decides what the screens show.
export function canSeeMargins(
  user: { memberRole?: string | null; canViewMargins?: boolean | null } | null | undefined,
): boolean {
  if (!user) return false;
  if (user.memberRole === "Owner") return true;
  if (user.memberRole === "Pharmacist") return !!user.canViewMargins;
  return false;
}

// STEP 33b: the Poisons Register's dispensing log holds patients' names and
// phone numbers. These must match the database rules on controlled_dispense:
// only the Owner and Pharmacists may read entries (rule controlled_select) or
// add one directly (rule controlled_insert). A Cashier's controlled sale is
// still recorded: at the Sales Counter, with a pharmacist's PIN. The database
// enforces it; these only decide what the Poisons Register page shows.
export function canReadRegisterLog(role: Role | null | undefined): boolean {
  return role === "Owner" || role === "Pharmacist";
}

export function canAddRegisterEntry(role: Role | null | undefined): boolean {
  return role === "Owner" || role === "Pharmacist";
}

// STEP 33b: who may add or change products. Must match the database rules
// products_insert and products_update (the Owner and Pharmacists).
// STEP 36f: nobody, in an API client: its products are managed through the
// API (Step 36b added the same condition to those database rules).
export function canEditProducts(role: Role | null | undefined, isApiClient = false): boolean {
  if (isApiClient) return false;
  return role === "Owner" || role === "Pharmacist";
}
