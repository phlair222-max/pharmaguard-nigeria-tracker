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
  | "settings";

const ROLE_PAGE_ACCESS: Record<Role, PageKey[]> = {
  Owner: [
    "dashboard", "inventory", "pos", "salesHistory",
    "suppliers", "reports", "forecast", "poisons", "audit", "settings",
  ],
  Pharmacist: [
    "dashboard", "inventory", "pos", "salesHistory",
    "reports", "forecast", "poisons", "settings",
    // deliberately excluded: suppliers, audit
  ],
  Cashier: [
    "dashboard", "inventory", "pos", "salesHistory", "poisons",
    // Poisons Register stays visible — legally required for controlled-drug dispensing
  ],
};

export function canAccessPage(role: Role | null | undefined, page: PageKey): boolean {
  if (!role) return false;
  return ROLE_PAGE_ACCESS[role]?.includes(page) ?? false;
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
export function canEditProducts(role: Role | null | undefined): boolean {
  return role === "Owner" || role === "Pharmacist";
}
