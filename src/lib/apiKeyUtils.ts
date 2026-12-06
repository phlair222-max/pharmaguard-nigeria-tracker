// =====================================================================
// src/lib/apiKeyUtils.ts
//
// Utilities for generating and managing Modular API keys and
// API-only client organizations.
// Column names match confirmed live schema:
//   api_keys: id, org_id, key_hash, key_prefix, name, scopes,
//             is_active, created_by, created_at, last_used_at, revoked_at
//   organizations: ..., subscription_tier, api_access_enabled, owner_id, email
//
// The raw key is shown ONCE at creation time, then discarded.
// Only the SHA-256 hash is persisted in the database.
//
// This is a STANDALONE B2B product. API clients are their own org rows
// (subscription_tier = 'api_only') with no relationship to pharmacy app
// tiers (free/basic/pro). Nothing here is invoked from the pharmacy app.
// STEP 30f: a pharmacy whose plan includes API access (today: Pro) can also
// be given API access and keys from the Admin page (listApiEligiblePharmacies).
// STEP 30f: two new permissions, margins:read and margins:write, decide
// whether a key may see cost prices / profit or set cost prices. They are
// never given unless the admin ticks them.
// STEP 36g: since Steps 36b-36f an API client is a pharmacy that uses
// PharmaGuard through the API (organizations.is_api_client). It gets its own
// Owner login (invited from the Admin page, see createApiClient and
// inviteApiClientOwner), pays for the API-only plan by card each month, and
// its Owner adds Pharmacists. The notes above about API clients never
// logging in describe how it worked before Step 36.
// =====================================================================

import { supabase } from "@/integrations/supabase/client";

// ── Key generation ────────────────────────────────────────────────────────────

function generateRawKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const hex   = Array.from(bytes).map(b => b.toString(16).padStart(2, "0")).join("");
  return `pg_live_${hex}`;
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const buf  = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(buf))
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
}

// ── Types ─────────────────────────────────────────────────────────────────────

export const ALL_SCOPES = [
  "inventory:read",
  "inventory:write",
  "sales:write",
  "sales_history:read",
  "poison_register:read",
  "poison_register:write",
  "disposal_report:read",
  "reports:read",
  "audit_trail:read",
  // STEP 30f: profit permissions (checked by the database since Step 30d)
  "margins:read",
  "margins:write",
] as const;

export type ApiScope = (typeof ALL_SCOPES)[number];

// STEP 30f: what each permission lets a key do, shown next to the tick boxes
// on the Admin page. "sensitive" permissions are highlighted there.
export const SCOPE_INFO: Record<ApiScope, { label: string; hint: string; sensitive?: boolean }> = {
  "inventory:read":        { label: "Read products",           hint: "Product list and stock (no cost prices)" },
  "inventory:write":       { label: "Add / change products",   hint: "Add products; change stock, selling price, batch, expiry" },
  "sales:write":           { label: "Record sales",            hint: "Reduces stock. A sale with a controlled medicine also needs \"Write Poisons Register\"" },
  "sales_history:read":    { label: "Read sales history",      hint: "Past sales (no profit)" },
  "poison_register:read":  { label: "Read Poisons Register",   hint: "Register entries" },
  "poison_register:write": { label: "Write Poisons Register",  hint: "Every entry needs the pharmacist's email and PIN" },
  "disposal_report:read":  { label: "Disposal report",         hint: "Expired stock for a NAFDAC destruction application" },
  "reports:read":          { label: "Reports",                 hint: "Sales totals (no profit)" },
  "audit_trail:read":      { label: "Audit trail",             hint: "Who did what, including PIN attempts" },
  "margins:read":          { label: "See cost & profit",       hint: "Adds cost prices and profit to products, sales history and reports", sensitive: true },
  "margins:write":         { label: "Set cost prices",         hint: "Only works together with \"Add / change products\"", sensitive: true },
};

export interface ApiKey {
  id:           string;
  orgId:        string;
  name:         string;
  keyPrefix:    string;
  scopes:       ApiScope[];
  isActive:     boolean;
  createdAt:    string;
  lastUsedAt:   string | null;
  revokedAt:    string | null;
}

export interface CreatedApiKey {
  rawKey:    string;  // Show ONCE, then discard — never stored
  keyPrefix: string;
  id:        string;
}

export interface ApiClientOrg {
  id:                string;
  name:              string;
  email:             string | null;
  subscriptionTier:  string;
  apiAccessEnabled:  boolean;
  status:            string;
  createdAt:         string;
  apiMonthlyQuota:   number;
  // STEP 36g
  isApiClient:           boolean;        // an API client, not a pharmacy that was given API access
  subscriptionExpiresAt: string | null;  // paid (or free) until
  billingStatus:         string | null;
  cancelAtPeriodEnd:     boolean;
  owner:                 ApiClientOwner;
}

// STEP 36g: who an API client belongs to.
//   handed_over   its own Owner has signed in and taken it over
//   invited       an Owner invite is waiting for this email
//   pharmaguard   still run by PharmaGuard: no Owner of its own, no invite waiting
//   not_api_client  a pharmacy that was given API access (it has its own Owner)
//   unknown       the Owner invites could not be loaded
export type ApiClientOwner =
  | { state: "handed_over"; email: string | null }
  | { state: "invited"; email: string; invitedAt: string }
  | { state: "pharmaguard" }
  | { state: "not_api_client" }
  | { state: "unknown" };

// ── Create an API client (Platform Admin only) ─────────────────────────────────
// STEP 36g: replaces createApiOnlyOrg, which inserted the pharmacy directly:
// no Owner invite, not marked as an API client, and no end date to its plan.
// The database function admin_create_api_client (Step 36c) checks the name,
// the Owner's email (not a platform admin, not already in another pharmacy)
// and the free start (in the future, at most one year), then creates the
// pharmacy on the API-only plan with API access on and paid until the end of
// the free start, plus the Owner invite, and writes the audit trail. Until the
// Owner signs in, the admin account is the pharmacy's nominal owner.

export async function createApiClient(params: {
  name:       string;
  ownerEmail: string;
  paidUntil:  string;   // ISO time: the end of the free start
}): Promise<string> {
  const { data, error } = await (supabase.rpc as any)("admin_create_api_client", {
    p_name:        params.name,
    p_owner_email: params.ownerEmail,
    p_paid_until:  params.paidUntil,
  });

  if (error) throw new Error(error.message);
  return data as string;
}

// ── Invite an API client's Owner (Platform Admin only) ─────────────────────────
// STEP 36g: for an API client still run by PharmaGuard (like Sola, set up before
// Step 36c) or whose invite went to the wrong email. admin_invite_api_owner
// (Step 36c) withdraws a waiting Owner invite, creates the new one, makes this
// email the client's contact email and writes the audit trail.

export async function inviteApiClientOwner(orgId: string, ownerEmail: string): Promise<void> {
  const { error } = await (supabase.rpc as any)("admin_invite_api_owner", {
    p_org_id:      orgId,
    p_owner_email: ownerEmail,
  });

  if (error) throw new Error(error.message);
}

// ── Set the date an API client's plan is paid (or free) until (Platform Admin only) ──
// STEP 36g: used by "Hand over" for the free start. The same change the
// Expires date on the Pharmacies tab makes. After this date the monthly card
// billing applies (renew-subscriptions).

export async function setApiClientPaidUntil(orgId: string, paidUntil: string): Promise<void> {
  const { error } = await (supabase.from as any)("organizations")
    .update({ subscription_expires_at: paidUntil })
    .eq("id", orgId);

  if (error) throw new Error(error.message);
}

// ── List all API client orgs (api_only tier, or any org with the add-on flag on) ──
// STEP 36g: also every API client (is_api_client), so one that moved to the
// Free plan and had its access switched off still appears, with its plan's
// end date, billing state and who it belongs to (from its Owner memberships).

export async function listApiClientOrgs(): Promise<ApiClientOrg[]> {
  const { data, error } = await (supabase.from as any)("organizations")
    .select("id, name, email, subscription_tier, api_access_enabled, status, created_at, api_monthly_quota, is_api_client, subscription_expires_at, billing_status, cancel_at_period_end")
    .or("subscription_tier.eq.api_only,api_access_enabled.eq.true,is_api_client.eq.true")
    .order("created_at", { ascending: false });

  if (error) throw new Error(error.message);

  const rows: any[] = data ?? [];
  const isClient = (r: any) => r.is_api_client === true || r.subscription_tier === "api_only";

  // STEP 36g: Owner memberships of the API clients: an active one means the
  // client's Owner has taken it over; an invited one (no account yet) means an
  // invite is waiting. If they cannot be read, the list still loads.
  const clientIds = rows.filter(isClient).map((r) => r.id);
  let owners: any[] | null = [];
  if (clientIds.length > 0) {
    const { data: m, error: mErr } = await (supabase.from as any)("memberships")
      .select("organization_id, user_id, status, invited_email, created_at")
      .in("organization_id", clientIds)
      .eq("role", "Owner")
      .in("status", ["active", "invited"]);
    owners = mErr ? null : (m ?? []);
  }
  const ownerOf = (r: any): ApiClientOwner => {
    if (!isClient(r)) return { state: "not_api_client" };
    if (owners === null) return { state: "unknown" };
    const mine = owners.filter((m) => m.organization_id === r.id);
    const active = mine.find((m) => m.status === "active" && m.user_id);
    if (active) return { state: "handed_over", email: active.invited_email ?? null };
    const waiting = mine
      .filter((m) => m.status === "invited" && !m.user_id && m.invited_email)
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
    if (waiting) return { state: "invited", email: waiting.invited_email, invitedAt: waiting.created_at };
    return { state: "pharmaguard" };
  };

  return rows.map((r: any) => ({
    id:               r.id,
    name:             r.name,
    email:            r.email,
    subscriptionTier: r.subscription_tier,
    apiAccessEnabled: r.api_access_enabled,
    status:           r.status,
    createdAt:        r.created_at,
    apiMonthlyQuota:  r.api_monthly_quota ?? 500,
    isApiClient:           isClient(r),
    subscriptionExpiresAt: r.subscription_expires_at ?? null,
    billingStatus:         r.billing_status ?? null,
    cancelAtPeriodEnd:     r.cancel_at_period_end === true,
    owner:                 ownerOf(r),
  }));
}

// ── Pharmacies that could be given API access (Platform Admin only) ──────────
// STEP 30f: pharmacies (not API-only clients) whose plan includes API access
// but whose API access is switched off. Switching it on (setOrgApiAccess)
// makes them appear in the API Clients list, where keys can be made.

export interface ApiEligiblePharmacy {
  id:               string;
  name:             string;
  subscriptionTier: string;
}

export async function listApiEligiblePharmacies(): Promise<ApiEligiblePharmacy[]> {
  const { data: plans, error: planErr } = await (supabase.from as any)("plan_config")
    .select("tier, can_api_access");
  if (planErr) throw new Error(planErr.message);

  const tiers: string[] = (plans ?? [])
    .filter((p: any) => p.can_api_access && p.tier !== "api_only")
    .map((p: any) => p.tier);
  if (tiers.length === 0) return [];

  const { data, error } = await (supabase.from as any)("organizations")
    .select("id, name, subscription_tier")
    .in("subscription_tier", tiers)
    .eq("api_access_enabled", false)
    .order("name", { ascending: true });
  if (error) throw new Error(error.message);

  return (data ?? []).map((r: any) => ({
    id:               r.id,
    name:             r.name,
    subscriptionTier: r.subscription_tier,
  }));
}

// ── Monthly usage — Platform Admin only ────────────────────────────────────────
// Returns a map of orgId -> requests used so far in the current calendar
// month. Orgs with no usage this month simply won't have a key in the map
// (treat missing as 0 on the caller side).

export async function getMonthlyUsage(): Promise<Record<string, number>> {
  const monthStart = new Date().toISOString().slice(0, 7) + "-01";

  const { data, error } = await (supabase.from as any)("api_client_usage")
    .select("org_id, request_count")
    .eq("month_start", monthStart);

  if (error) throw new Error(error.message);

  const usage: Record<string, number> = {};
  for (const row of data ?? []) {
    usage[row.org_id] = row.request_count;
  }
  return usage;
}

// ── Update quota — Platform Admin only ──────────────────────────────────────────
// Manual top-up for now. A self-serve Paystack flow can call this same
// function once wired up — this is the single source of truth for the
// quota value, regardless of how it gets triggered.

export async function setOrgQuota(orgId: string, quota: number): Promise<void> {
  const { error } = await (supabase.from as any)("organizations")
    .update({ api_monthly_quota: quota })
    .eq("id", orgId);

  if (error) throw new Error(error.message);
}

// ── Toggle org API access (Platform Admin only) ───────────────────────────────
// Used both to provision api_only clients and to grant the Pro add-on to
// an existing pharmacy org, should that model ever be used.
// (STEP 36g: a new API client already has access on; see createApiClient.)

export async function setOrgApiAccess(orgId: string, enabled: boolean): Promise<void> {
  const { error } = await (supabase.from as any)("organizations")
    .update({ api_access_enabled: enabled })
    .eq("id", orgId);

  if (error) throw new Error(error.message);
}

// ── Create key ────────────────────────────────────────────────────────────────

export async function createApiKey(params: {
  orgId:  string;
  name:   string;
  scopes: ApiScope[];
}): Promise<CreatedApiKey> {
  const rawKey    = generateRawKey();
  const keyHash   = await sha256Hex(rawKey);
  const keyPrefix = rawKey.slice(0, 12); // e.g. "pg_live_8f2a"

  const { data, error } = await supabase
    .from("api_keys")
    .insert({
      org_id:     params.orgId,
      key_hash:   keyHash,
      key_prefix: keyPrefix,
      name:       params.name,
      scopes:     params.scopes,
      is_active:  true,
    })
    .select("id")
    .single();

  if (error) throw new Error(error.message);

  return { rawKey, keyPrefix, id: data.id };
}

// ── List keys for one org ───────────────────────────────────────────────────────

export async function listApiKeys(orgId: string): Promise<ApiKey[]> {
  const { data, error } = await supabase
    .from("api_keys")
    .select("id, org_id, name, key_prefix, scopes, is_active, created_at, last_used_at, revoked_at")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false });

  if (error) throw new Error(error.message);

  return (data ?? []).map(r => ({
    id:         r.id,
    orgId:      r.org_id,
    name:       r.name,
    keyPrefix:  r.key_prefix,
    scopes:     r.scopes as ApiScope[],
    isActive:   r.is_active,
    createdAt:  r.created_at,
    lastUsedAt: r.last_used_at,
    revokedAt:  r.revoked_at,
  }));
}

// ── Revoke ────────────────────────────────────────────────────────────────────
// Soft delete only — row stays for audit trail.

export async function revokeApiKey(keyId: string): Promise<void> {
  const { error } = await supabase
    .from("api_keys")
    .update({
      is_active:  false,
      revoked_at: new Date().toISOString(),
    })
    .eq("id", keyId);

  if (error) throw new Error(error.message);
}

// ── Reactivate ────────────────────────────────────────────────────────────────

export async function reactivateApiKey(keyId: string): Promise<void> {
  const { error } = await supabase
    .from("api_keys")
    .update({
      is_active:  true,
      revoked_at: null,
    })
    .eq("id", keyId);

  if (error) throw new Error(error.message);
}
