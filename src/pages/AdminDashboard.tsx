import { useEffect, useState, useCallback } from "react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Building2,
  Users,
  Package,
  TrendingUp,
  ShieldCheck,
  Eye,
  Trash2,
  RefreshCw,
  LogIn,
  Save,
  KeyRound,
  Plus,
  Copy,
  Ban,
  ChevronDown, // STEP 36k-2: RotateCcw (Reactivate) removed
  ChevronUp,
  Check,
  Lock,
  Loader2,
  UserCheck, // STEP 36g
  Send,      // STEP 36g
} from "lucide-react";
import {
  ALL_SCOPES,
  SCOPE_INFO,                 // STEP 30f
  type ApiScope,
  type ApiKey,
  type ApiClientOrg,
  type ApiEligiblePharmacy,   // STEP 30f
  createApiClient,            // STEP 36g: replaces createApiOnlyOrg
  inviteApiClientOwner,       // STEP 36g
  setApiClientPaidUntil,      // STEP 36g
  listApiClientOrgs,
  listApiEligiblePharmacies,  // STEP 30f
  setOrgApiAccess,
  createApiKey,
  listApiKeys,
  revokeApiKey,              // STEP 36k-2: reactivateApiKey no longer used (a revoked key stays revoked)
  getMonthlyUsage,
  setOrgQuota,
} from "@/lib/apiKeyUtils";

const ADMIN_EMAIL = "phlair222@gmail.com";

type OrgRow = {
  id: string;
  name: string;
  owner_id: string;
  owner_email: string;
  status: string;
  subscription_tier: string;
  subscription_expires_at: string | null;
  is_api_client?: boolean | null; // STEP 36g
  created_at: string;
  member_count: number;
  product_count: number;
  sales_total: number;
};

const TIERS = ["free", "basic", "pro"];

// STEP 36g: an API client (Step 36c) can only be on Free or the API-only plan,
// and any other pharmacy only on Free, Basic or Pro: the database refuses a
// payment for the wrong kind of plan, so the Admin page offers only these.
const API_CLIENT_TIERS = ["free", "api_only"];
function isApiClientOrg(o: { is_api_client?: boolean | null; subscription_tier: string }) {
  return o.is_api_client === true || o.subscription_tier === "api_only";
}
function tierLabel(tier: string) {
  return tier === "api_only" ? "API only" : tier;
}

type PlanRow = {
  tier: string;
  display_name: string;
  price_monthly: number;
  seat_price_monthly: number | null;
  max_products: number;
  max_staff: number;
  max_sales_history_days: number;
  can_ai_forecast: boolean;
  can_poisons_register: boolean;
  can_reports: boolean;
  can_suppliers: boolean;
  can_audit_trail: boolean;
  // STEP 15d (Nov 2026): was missing from this editor entirely, so the
  // Disposal Report setting could not be seen or changed here (Basic had
  // it switched on unnoticed — fixed in Step 15a).
  can_disposal_report: boolean;
  // STEP 37f-3d: branches (Step 37d-4) and extra branches (Step 37f-3b)
  max_branches: number;                  // open branches included, the Main branch included (-1 = no limit)
  branch_price_monthly: number | null;   // ₦ a month for each open branch beyond max_branches (null = none sold)
};

// ── View As snapshot shape ─────────────────────────────────────────────────
// Mirrors exactly what admin_get_org_snapshot() returns. Deliberately does
// NOT include controlled_dispense — see the RPC's own comments for why.
type OrgSnapshotProduct = {
  id: string;
  name: string;
  generic: string;
  quantity: number;
  reorder_level: number;
  selling_price: number;
  cost_price: number | null;
  expiry: string | null;
  supplier: string;
  category: string;
};
type OrgSnapshotSaleItem = {
  product_id: string | null;
  name: string;
  qty: number;
  price: number;
  cost: number | null;
};
type OrgSnapshotSale = {
  id: string;
  total: number;
  profit: number;
  payment: string;
  cashier: string;
  customer: string | null;
  created_at: string;
  sale_items: OrgSnapshotSaleItem[];
};
type OrgSnapshotSupplier = {
  id: string;
  name: string;
  contact_person: string | null;
  phone: string | null;
  email: string | null;
};
type OrgSnapshot = {
  organization: { id: string; name: string } & Record<string, unknown>;
  products: OrgSnapshotProduct[];
  suppliers: OrgSnapshotSupplier[];
  sales: OrgSnapshotSale[];
};

function tierColor(tier: string) {
  if (tier === "pro") return "bg-violet-500/15 text-violet-400 border-violet-500/30";
  if (tier === "basic") return "bg-blue-500/15 text-blue-400 border-blue-500/30";
  if (tier === "api_only") return "bg-teal-500/15 text-teal-400 border-teal-500/30"; // STEP 36g
  return "bg-zinc-500/15 text-zinc-400 border-zinc-500/30";
}

function statusColor(status: string) {
  if (status === "active") return "bg-emerald-500/15 text-emerald-400 border-emerald-500/30";
  if (status === "suspended") return "bg-red-500/15 text-red-400 border-red-500/30";
  return "bg-zinc-500/15 text-zinc-400 border-zinc-500/30";
}

export default function AdminDashboard() {
  const [orgs, setOrgs] = useState<OrgRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<OrgRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  // ── View As state ──────────────────────────────────────────────────────
  // Everything the panel needs lives here, in this one component, sourced
  // from exactly one place: the admin_get_org_snapshot RPC result. There is
  // no separate "banner state" and "data state" to drift apart — the label
  // shown in the dialog title and the tables rendered below it come from
  // the same `snapshot` object.
  const [viewingOrg, setViewingOrg] = useState<OrgRow | null>(null);
  const [snapshot, setSnapshot] = useState<OrgSnapshot | null>(null);
  const [snapshotLoading, setSnapshotLoading] = useState(false);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);

  // Gate: only render for the platform admin
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      setIsAdmin(data.user?.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase());
    });
  }, []);

  const fetchOrgs = useCallback(async () => {
    setLoading(true);
    try {
      // Fetch all organizations
      const { data: orgData, error: orgErr } = await supabase
        .from("organizations")
        .select("*")
        .order("created_at", { ascending: false });
      if (orgErr) throw orgErr;

      // For each org, fetch counts + owner email in parallel
      const enriched = await Promise.all(
        (orgData || []).map(async (org) => {
          const [membersR, productsR, salesR, ownerR] = await Promise.all([
            supabase
              .from("memberships")
              .select("id", { count: "exact", head: true })
              .eq("organization_id", org.id)
              .eq("status", "active"),
            supabase
              .from("products")
              .select("id", { count: "exact", head: true })
              .eq("organization_id", org.id),
            supabase
              .from("sales")
              .select("total")
              .eq("organization_id", org.id),
            // owner email via profiles (email stored there)
            supabase
              .from("profiles")
              .select("email")
              .eq("id", org.owner_id)
              .maybeSingle(),
          ]);

          const sales_total = ((salesR.data || []) as { total: number }[]).reduce(
            (acc, s) => acc + (s.total || 0),
            0
          );

          return {
            ...org,
            owner_email: (ownerR.data as { email?: string } | null)?.email || org.owner_id,
            member_count: membersR.count || 0,
            product_count: productsR.count || 0,
            sales_total,
          } as OrgRow;
        })
      );

      setOrgs(enriched);
    } catch (e: unknown) {
      toast.error("Failed to load organizations: " + (e instanceof Error ? e.message : String(e)));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isAdmin) fetchOrgs();
  }, [isAdmin, fetchOrgs]);

  const updateOrg = async (
    org: OrgRow,
    patch: Partial<Pick<OrgRow, "status" | "subscription_tier" | "subscription_expires_at">>
  ) => {
    setUpdatingId(org.id);
    const { error } = await supabase
      .from("organizations")
      .update(patch)
      .eq("id", org.id);
    if (error) {
      toast.error("Update failed: " + error.message);
    } else {
      toast.success("Organization updated");
      setOrgs((prev) =>
        prev.map((o) => (o.id === org.id ? { ...o, ...patch } : o))
      );
    }
    setUpdatingId(null);
  };

  // STEP 12: org deletion goes through admin_delete_organization().
  // Since Step 12 (three-tier record keeping) it ONLY deletes a pharmacy
  // that has no records of any kind (no staff or owner accounts, products,
  // suppliers, sales, poisons register, audit trail, payments, saved card,
  // API keys, etc.). For any pharmacy that has been used, the database
  // refuses with a message saying to suspend it instead, and that message
  // is shown to the admin as-is. The database also blocks deleting sales
  // and sale items outright, so a pharmacy's records can never be wiped
  // from here. (The older comment that stood here described clearing
  // sale_items first — that behaviour no longer exists.)
  const deleteOrg = async (org: OrgRow) => {
    setDeleting(true);
    const { error } = await supabase.rpc("admin_delete_organization", {
      p_org_id: org.id,
    });
    setDeleting(false);
    if (error) {
      toast.error("Delete failed: " + error.message);
    } else {
      toast.success(`"${org.name}" deleted`);
      setOrgs((prev) => prev.filter((o) => o.id !== org.id));
    }
    setDeleteTarget(null);
  };

  // FIX: real "View As". Calls admin_get_org_snapshot(), a read-only,
  // audit-logged RPC scoped to exactly this org. The dialog that renders
  // below is the ONLY consumer of this data — the sidebar, Dashboard,
  // Inventory, etc. are completely untouched by this action, so there is
  // no possibility of the banner claiming one org while some other part
  // of the UI shows a different one. See admin_get_org_snapshot_rpc.sql
  // for why controlled_dispense (Poisons Register) is deliberately
  // excluded from this payload.
  const openViewAs = async (org: OrgRow) => {
    setViewingOrg(org);
    setSnapshot(null);
    setSnapshotError(null);
    setSnapshotLoading(true);
    try {
      const { data, error } = await supabase.rpc("admin_get_org_snapshot", {
        p_org_id: org.id,
      });
      if (error) throw error;
      setSnapshot(data as OrgSnapshot);
    } catch (e: unknown) {
      setSnapshotError(e instanceof Error ? e.message : String(e));
    } finally {
      setSnapshotLoading(false);
    }
  };

  const closeViewAs = () => {
    setViewingOrg(null);
    setSnapshot(null);
    setSnapshotError(null);
  };

  // ── Stats ─────────────────────────────────────────────────
  const totalOrgs = orgs.length;
  const activeOrgs = orgs.filter((o) => o.status === "active").length;
  const totalRevenue = orgs.reduce((a, o) => a + o.sales_total, 0);
  const proOrgs = orgs.filter((o) => o.subscription_tier === "pro").length;

  // ── Filter ────────────────────────────────────────────────
  const filtered = orgs.filter(
    (o) =>
      o.name.toLowerCase().includes(search.toLowerCase()) ||
      o.owner_email.toLowerCase().includes(search.toLowerCase())
  );

  // ── Guard ─────────────────────────────────────────────────
  if (isAdmin === null) return null;
  if (!isAdmin) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-3 text-muted-foreground">
        <ShieldCheck className="h-12 w-12 opacity-30" />
        <p className="text-lg font-medium">Access denied</p>
        <p className="text-sm">This page is restricted to platform administrators.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Platform Admin</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            All pharmacies and API clients on PharmaGuard NG
          </p>
        </div>
      </div>

      <Tabs defaultValue="pharmacies" className="w-full">
        <TabsList>
          <TabsTrigger value="pharmacies" className="gap-1.5">
            <Building2 className="h-3.5 w-3.5" />
            Pharmacies
          </TabsTrigger>
          <TabsTrigger value="plans" className="gap-1.5">
            <Save className="h-3.5 w-3.5" />
            Plan Config
          </TabsTrigger>
          <TabsTrigger value="api" className="gap-1.5">
            <KeyRound className="h-3.5 w-3.5" />
            API Clients
          </TabsTrigger>
        </TabsList>

        {/* ── PHARMACIES TAB ─────────────────────────────────────────── */}
        <TabsContent value="pharmacies" className="space-y-4 mt-4">
          <div className="flex items-center justify-end">
            <Button
              variant="outline"
              size="sm"
              onClick={fetchOrgs}
              disabled={loading}
              className="gap-2"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          </div>

          {/* Stats cards */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { label: "Total pharmacies", value: totalOrgs, icon: Building2, color: "text-blue-400" },
              { label: "Active", value: activeOrgs, icon: ShieldCheck, color: "text-emerald-400" },
              { label: "Pro tier", value: proOrgs, icon: TrendingUp, color: "text-violet-400" },
              {
                // This adds up the pharmacies' OWN sales to their customers.
                // It is NOT PharmaGuard's subscription income (that lives in
                // payment_transactions), so it must not be called "revenue".
                label: "Total pharmacy sales",
                value: `₦${totalRevenue.toLocaleString()}`,
                icon: TrendingUp,
                color: "text-amber-400",
              },
            ].map(({ label, value, icon: Icon, color }) => (
              <div
                key={label}
                className="rounded-xl border bg-card p-4 space-y-2"
              >
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Icon className={`h-4 w-4 ${color}`} />
                  <span className="text-xs">{label}</span>
                </div>
                <p className="text-2xl font-bold">{value}</p>
              </div>
            ))}
          </div>

          {/* Search */}
          <Input
            placeholder="Search by pharmacy name or owner email…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="max-w-sm"
          />

          {/* Table */}
          {loading ? (
            <div className="flex items-center gap-2 text-muted-foreground py-12 justify-center">
              <RefreshCw className="h-4 w-4 animate-spin" />
              <span>Loading organizations…</span>
            </div>
          ) : filtered.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground text-sm">
              No organizations found.
            </div>
          ) : (
            <div className="rounded-xl border overflow-x-auto">
              {/* Scrolls sideways on narrow screens so the Actions column
                  (view / log in / delete) is never cut off. */}
              <table className="w-full min-w-[960px] text-sm">
                <thead>
                  <tr className="border-b bg-muted/40 text-left text-muted-foreground">
                    <th className="px-4 py-3 font-medium">Pharmacy</th>
                    <th className="px-4 py-3 font-medium">Owner</th>
                    <th className="px-4 py-3 font-medium text-center">
                      <Users className="h-3.5 w-3.5 inline mr-1" />Staff
                    </th>
                    <th className="px-4 py-3 font-medium text-center">
                      <Package className="h-3.5 w-3.5 inline mr-1" />Products
                    </th>
                    <th className="px-4 py-3 font-medium text-right">Sales</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Tier</th>
                    <th className="px-4 py-3 font-medium">Expires</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((org) => (
                    <tr
                      key={org.id}
                      className="border-b last:border-0 hover:bg-muted/20 transition-colors"
                    >
                      <td className="px-4 py-3 font-medium max-w-[160px] truncate">
                        {org.name}
                        {/* STEP 36g: API clients are marked (one on Free looks like any other Free pharmacy) */}
                        {isApiClientOrg(org) && (
                          <div className="text-[10px] font-normal text-teal-400">API client</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground max-w-[180px] truncate text-xs">
                        {org.owner_email}
                      </td>
                      <td className="px-4 py-3 text-center">{org.member_count}</td>
                      <td className="px-4 py-3 text-center">{org.product_count}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs">
                        ₦{org.sales_total.toLocaleString()}
                      </td>

                      {/* Status toggle */}
                      <td className="px-4 py-3">
                        <Select
                          value={org.status}
                          onValueChange={(v) => updateOrg(org, { status: v })}
                          disabled={updatingId === org.id}
                        >
                          <SelectTrigger className="h-7 w-[110px] text-xs border-0 bg-transparent p-0 focus:ring-0">
                            <Badge className={`text-xs border ${statusColor(org.status)}`}>
                              {org.status}
                            </Badge>
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="active">active</SelectItem>
                            <SelectItem value="suspended">suspended</SelectItem>
                          </SelectContent>
                        </Select>
                      </td>

                      {/* Tier select */}
                      <td className="px-4 py-3">
                        <Select
                          value={org.subscription_tier}
                          onValueChange={(v) => updateOrg(org, { subscription_tier: v })}
                          disabled={updatingId === org.id}
                        >
                          <SelectTrigger className="h-7 w-[90px] text-xs border-0 bg-transparent p-0 focus:ring-0">
                            <Badge className={`text-xs border ${tierColor(org.subscription_tier)}`}>
                              {tierLabel(org.subscription_tier) /* STEP 36g */}
                            </Badge>
                          </SelectTrigger>
                          <SelectContent>
                            {(isApiClientOrg(org) ? API_CLIENT_TIERS : TIERS).map((t) => ( /* STEP 36g */
                              <SelectItem key={t} value={t}>{tierLabel(t)}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </td>

                      {/* Expiry date */}
                      <td className="px-4 py-3">
                        <input
                          type="date"
                          className="text-xs bg-transparent border-0 text-muted-foreground focus:outline-none focus:ring-0 w-[110px]"
                          value={org.subscription_expires_at?.slice(0, 10) ?? ""}
                          onChange={(e) =>
                            updateOrg(org, {
                              subscription_expires_at: e.target.value
                                ? new Date(e.target.value).toISOString()
                                : null,
                            })
                          }
                        />
                      </td>

                      {/* Actions */}
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-muted-foreground hover:text-foreground"
                            title="View as this org (read-only)"
                            onClick={() => openViewAs(org)}
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-muted-foreground hover:text-foreground"
                            title="Open app as this org owner"
                            onClick={() => {
                              // Copy org ID to clipboard for manual session switch
                              navigator.clipboard.writeText(org.owner_email);
                              toast.info(`Owner email copied: ${org.owner_email}`);
                            }}
                          >
                            <LogIn className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-red-400 hover:text-red-300 hover:bg-red-500/10"
                            title="Delete organization"
                            onClick={() => setDeleteTarget(org)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </TabsContent>

        {/* ── PLAN CONFIG TAB ────────────────────────────────────────── */}
        <TabsContent value="plans" className="mt-4">
          <PlanConfigTab />
        </TabsContent>

        {/* ── API CLIENTS TAB ────────────────────────────────────────── */}
        <TabsContent value="api" className="mt-4">
          <ApiClientsTab />
        </TabsContent>
      </Tabs>

      {/* Delete confirm dialog */}
      <AlertDialog open={!!deleteTarget} onOpenChange={() => !deleting && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete "{deleteTarget?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>
              Only a pharmacy with no records at all can be deleted — no staff, products,
              suppliers, sales, poisons register entries, payments or audit trail.
              If this pharmacy has any records, nothing will be deleted and you will be
              told to suspend it instead (pharmacy records must be kept by law).
              Deleting an empty pharmacy cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              disabled={deleting}
              onClick={() => deleteTarget && deleteOrg(deleteTarget)}
            >
              {deleting ? "Checking…" : "Delete if empty"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ── View As dialog ──────────────────────────────────────────────
          The ONLY place this org's data is rendered. Title and tables are
          both driven by `snapshot`, fetched fresh from
          admin_get_org_snapshot() each time this opens — nothing here
          reads from global app state, so there is no way for this label
          to say one org while the data shown is actually another's. */}
      <Dialog open={!!viewingOrg} onOpenChange={(o) => !o && closeViewAs()}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-amber-400" />
              Viewing "{viewingOrg?.name}" — read-only
            </DialogTitle>
            <DialogDescription>
              This preview is logged to the audit trail. It does not include Poisons
              Register / controlled-dispense records. Nothing here can be edited.
            </DialogDescription>
          </DialogHeader>

          {snapshotLoading && (
            <div className="flex items-center gap-2 text-muted-foreground py-12 justify-center">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Loading org data…</span>
            </div>
          )}

          {snapshotError && (
            <div className="text-sm text-red-400 py-6 text-center">
              Failed to load preview: {snapshotError}
            </div>
          )}

          {snapshot && !snapshotLoading && (
            <Tabs defaultValue="products" className="w-full">
              <TabsList>
                <TabsTrigger value="products">
                  Products ({snapshot.products.length})
                </TabsTrigger>
                <TabsTrigger value="sales">
                  Sales, last 90d ({snapshot.sales.length})
                </TabsTrigger>
                <TabsTrigger value="suppliers">
                  Suppliers ({snapshot.suppliers.length})
                </TabsTrigger>
              </TabsList>

              <TabsContent value="products" className="mt-3">
                {snapshot.products.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-6 text-center">No products.</p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Name</TableHead>
                        <TableHead className="text-right">Qty</TableHead>
                        <TableHead className="text-right">Reorder</TableHead>
                        <TableHead className="text-right">Price</TableHead>
                        <TableHead>Supplier</TableHead>
                        <TableHead>Expiry</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {snapshot.products.map((p) => (
                        <TableRow key={p.id}>
                          <TableCell className="text-xs">{p.name}</TableCell>
                          <TableCell className="text-right text-xs">{p.quantity}</TableCell>
                          <TableCell className="text-right text-xs">{p.reorder_level}</TableCell>
                          <TableCell className="text-right text-xs">
                            ₦{Number(p.selling_price).toLocaleString()}
                          </TableCell>
                          <TableCell className="text-xs">{p.supplier}</TableCell>
                          <TableCell className="text-xs">{p.expiry || "—"}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </TabsContent>

              <TabsContent value="sales" className="mt-3">
                {snapshot.sales.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-6 text-center">
                    No sales in the last 90 days.
                  </p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Date</TableHead>
                        <TableHead>Cashier</TableHead>
                        <TableHead>Items</TableHead>
                        <TableHead className="text-right">Total</TableHead>
                        <TableHead>Payment</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {snapshot.sales.map((s) => (
                        <TableRow key={s.id}>
                          <TableCell className="text-xs">
                            {new Date(s.created_at).toLocaleString()}
                          </TableCell>
                          <TableCell className="text-xs">{s.cashier}</TableCell>
                          <TableCell className="text-xs">{s.sale_items.length}</TableCell>
                          <TableCell className="text-right text-xs">
                            ₦{Number(s.total).toLocaleString()}
                          </TableCell>
                          <TableCell className="text-xs">
                            <Badge variant="outline">{s.payment}</Badge>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </TabsContent>

              <TabsContent value="suppliers" className="mt-3">
                {snapshot.suppliers.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-6 text-center">No suppliers.</p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Name</TableHead>
                        <TableHead>Contact</TableHead>
                        <TableHead>Phone</TableHead>
                        <TableHead>Email</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {snapshot.suppliers.map((s) => (
                        <TableRow key={s.id}>
                          <TableCell className="text-xs">{s.name}</TableCell>
                          <TableCell className="text-xs">{s.contact_person || "—"}</TableCell>
                          <TableCell className="text-xs">{s.phone || "—"}</TableCell>
                          <TableCell className="text-xs">{s.email || "—"}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </TabsContent>
            </Tabs>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ── Plan Config Tab ───────────────────────────────────────────────────────────
function PlanConfigTab() {
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [saving, setSaving] = useState<string | null>(null);

  useEffect(() => {
    (supabase.from as any)("plan_config").select("*").order("price_monthly")
      .then(({ data }: any) => { if (data) setPlans(data); });
  }, []);

  const update = (tier: string, field: keyof PlanRow, value: any) => {
    setPlans((prev) => prev.map((p) => p.tier === tier ? { ...p, [field]: value } : p));
  };

  const save = async (plan: PlanRow) => {
    // STEP 37f-3d: the same rules as the database (it refuses anything else)
    const maxBranches = Number(plan.max_branches);
    if (!Number.isInteger(maxBranches) || (maxBranches !== -1 && maxBranches < 1)) {
      toast.error("Included Branches must be 1 or more (the Main branch counts), or -1 for no limit");
      return;
    }
    if (plan.branch_price_monthly != null && !(Number(plan.branch_price_monthly) >= 0)) {
      toast.error("The extra branch price cannot be below 0");
      return;
    }
    setSaving(plan.tier);
    const { error } = await (supabase.from as any)("plan_config")
      .update({
        display_name: plan.display_name,
        price_monthly: plan.price_monthly,
        seat_price_monthly: plan.seat_price_monthly,
        max_products: plan.max_products,
        max_staff: plan.max_staff,
        max_sales_history_days: plan.max_sales_history_days,
        can_ai_forecast: plan.can_ai_forecast,
        can_poisons_register: plan.can_poisons_register,
        can_reports: plan.can_reports,
        can_suppliers: plan.can_suppliers,
        can_audit_trail: plan.can_audit_trail,
        can_disposal_report: plan.can_disposal_report,
        max_branches: maxBranches,                                                                    // STEP 37f-3d
        branch_price_monthly: plan.branch_price_monthly != null && Number(plan.branch_price_monthly) > 0
          ? Number(plan.branch_price_monthly) : null,                                                  // STEP 37f-3d: 0 = none sold
        updated_at: new Date().toISOString(),
      })
      .eq("tier", plan.tier);
    setSaving(null);
    if (error) { toast.error("Failed to save: " + error.message); return; }
    toast.success(`${plan.display_name} plan saved`);
  };

  const tierColor = (tier: string) => {
    if (tier === "pro") return "border-violet-500/40 bg-violet-500/5";
    if (tier === "basic") return "border-blue-500/40 bg-blue-500/5";
    if (tier === "api_only") return "border-teal-500/40 bg-teal-500/5"; // STEP 36g
    return "border-zinc-500/40";
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Plan Configuration</h2>
        {/* STEP 36g: the API-only plan is shown and edited here too (since Step 36d
            API clients pay for it by card each month, like Basic and Pro) */}
        <p className="text-sm text-muted-foreground">Edit pricing and feature limits for each plan: Free, Basic and Pro for pharmacies, and API Only for API clients (pharmacies that use PharmaGuard through the API).</p>
      </div>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {plans.map((plan) => (
          <div key={plan.tier} className={`rounded-xl border p-4 space-y-4 ${tierColor(plan.tier)}`}>
            <div className="flex items-center justify-between">
              <h3 className="font-semibold capitalize">{plan.display_name}</h3>
              <Badge variant="outline" className="text-xs capitalize">{plan.tier === "api_only" ? "API only" : plan.tier}</Badge>
            </div>
            {plan.tier === "api_only" && ( /* STEP 36g */
              <p className="text-xs text-muted-foreground">
                For API clients only. They see POS, Inventory (view only), Poisons Register,
                Reports, Audit Trail and Settings, and can add Pharmacists only (no Cashiers),
                whatever the switches below say.
              </p>
            )}

            <div className="space-y-3">
              <div>
                <Label className="text-xs">Monthly Price (₦)</Label>
                <Input
                  type="number"
                  value={plan.price_monthly}
                  onChange={(e) => update(plan.tier, "price_monthly", Number(e.target.value))}
                  className="mt-1"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <Label className="text-xs">Max Products</Label>
                  <Input
                    type="number"
                    value={plan.max_products}
                    onChange={(e) => update(plan.tier, "max_products", Number(e.target.value))}
                    className="mt-1"
                    placeholder="-1=∞"
                  />
                </div>
                <div>
                  <Label className="text-xs">Included Staff</Label>
                  <Input
                    type="number"
                    value={plan.max_staff}
                    onChange={(e) => update(plan.tier, "max_staff", Number(e.target.value))}
                    className="mt-1"
                    placeholder="-1=∞"
                  />
                </div>
                <div>
                  <Label className="text-xs">History (days)</Label>
                  <Input
                    type="number"
                    value={plan.max_sales_history_days}
                    onChange={(e) => update(plan.tier, "max_sales_history_days", Number(e.target.value))}
                    className="mt-1"
                    placeholder="-1=∞"
                  />
                </div>
              </div>

              {/* incremental per-seat price, used by create-staff-seat once
                  a staff member goes beyond "Included Staff" above */}
              <div>
                <Label className="text-xs">Extra Seat Price (₦/month)</Label>
                <Input
                  type="number"
                  value={plan.seat_price_monthly ?? ""}
                  onChange={(e) => update(plan.tier, "seat_price_monthly", e.target.value ? Number(e.target.value) : null)}
                  className="mt-1"
                  placeholder="Not set — seats beyond the included count can't be charged yet"
                />
                <p className="text-xs text-muted-foreground mt-1">
                  Charged per staff member beyond "Included Staff" above. Leave blank to block adding extra seats on this tier until priced.
                </p>
              </div>

              {/* STEP 37f-3d: branches included, and the price of each extra open branch */}
              <div className="grid grid-cols-2 items-end gap-2">
                <div>
                  <Label className="text-xs">Included Branches</Label>
                  <Input
                    type="number"
                    value={plan.max_branches ?? 1}
                    min={-1}
                    onChange={(e) => update(plan.tier, "max_branches", e.target.value === "" ? 1 : Number(e.target.value))}
                    className="mt-1"
                    placeholder="-1=∞"
                    aria-label={`Included Branches for ${plan.display_name}`}
                  />
                </div>
                <div>
                  <Label className="text-xs">Extra Branch Price (₦/month)</Label>
                  <Input
                    type="number"
                    value={plan.branch_price_monthly ?? ""}
                    min={0}
                    onChange={(e) => update(plan.tier, "branch_price_monthly", e.target.value ? Number(e.target.value) : null)}
                    className="mt-1"
                    placeholder="Not sold"
                    aria-label={`Extra Branch Price for ${plan.display_name}`}
                  />
                </div>
              </div>
              <p className="text-xs text-muted-foreground -mt-2">
                Open branches beyond "Included Branches" (the Main branch counts) cost this much each a month, with the plan.
                The first payment covers the days until the pharmacy's next billing date. Leave the price blank and the plan
                sells no extra branches: a pharmacy moved to it has its extra branches closed (newest first, records kept),
                and any already open on it are not charged.
              </p>

              <div className="space-y-2 pt-1">
                <Label className="text-xs text-muted-foreground uppercase tracking-wide">Features</Label>
                {([
                  ["can_reports", "Reports & Exports"],
                  ["can_suppliers", "Suppliers Module"],
                  ["can_poisons_register", "Poisons Register"],
                  ["can_audit_trail", "Audit Trail"],
                  ["can_ai_forecast", "AI Forecast"],
                  // STEP 15d: the Dashboard's Disposal Report (Pro only today).
                  // STEP 30f: renamed — since Step 17 it is the NAFDAC disposal
                  // inventory, not AI; the same switch now also controls the API's
                  // /disposal_report route.
                  ["can_disposal_report", "Disposal Report (NAFDAC)"],
                ] as [keyof PlanRow, string][]).map(([field, label]) => (
                  <div key={field} className="flex items-center justify-between">
                    <Label className="text-xs font-normal">{label}</Label>
                    <Switch
                      checked={!!plan[field]}
                      onCheckedChange={(v) => update(plan.tier, field, v)}
                    />
                  </div>
                ))}
              </div>
            </div>

            <Button
              className="w-full gap-2"
              size="sm"
              onClick={() => save(plan)}
              disabled={saving === plan.tier}
            >
              <Save className="h-3.5 w-3.5" />
              {saving === plan.tier ? "Saving…" : "Save Changes"}
            </Button>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">Tip: set max values to -1 for unlimited. Existing sessions reload plan config on next login.</p>
    </div>
  );
}

// ── API Clients Tab ────────────────────────────────────────────────────────────
// STEP 36g: an API client is a pharmacy that uses PharmaGuard through the API
// (Steps 36b-36f). The admin creates it here with its Owner's email and a free
// start; the Owner signs in with that email, takes it over, pays for the
// API-only plan by card each month and adds Pharmacists. An API client set up
// before that (like Sola) is handed over with "Hand over". Keys are still
// created here and handed to the client. (Before Step 36, API clients never
// logged into the pharmacy app.)
// STEP 30f: a pharmacy whose plan includes API access (today: Pro) can also be
// given API access here; it then appears in this list and gets keys the same way.

// STEP 36g: "free until" dates. A date picked here means the end of that day
// in Lagos (23:59 WAT), so "free until 5 Jan" includes all of 5 Jan.
const DAY_MS = 86400000;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/; // the same check the database makes
const lagosDay = (d: Date) => new Date(d.getTime() + 3600000).toISOString().slice(0, 10); // WAT is UTC+1 all year
const endOfLagosDay = (ymd: string) => new Date(`${ymd}T23:59:00+01:00`).toISOString();
const daysFromToday = (n: number) => lagosDay(new Date(Date.now() + n * DAY_MS));
const oneYearFromNow = () => { const d = new Date(); d.setFullYear(d.getFullYear() + 1); return d; };
const lastFreeDay = () => lagosDay(new Date(oneYearFromNow().getTime() - DAY_MS));
const fmtDay = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Africa/Lagos" });
function freeUntilProblem(ymd: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return "Choose the date the free start ends";
  const t = new Date(endOfLagosDay(ymd)).getTime();
  if (!(t > Date.now())) return "The free start must end in the future";
  if (t > oneYearFromNow().getTime()) return "The free start can be at most one year";
  return null;
}
// what an API client's plan looks like today, in words
function apiClientPlanText(org: ApiClientOrg): string {
  if (org.subscriptionTier === "free") return "On Free: no plan, so the API is off. Its Owner can subscribe again in Settings > Plan & Billing.";
  if (org.subscriptionTier !== "api_only") return `Plan: ${org.subscriptionTier}`;
  if (!org.subscriptionExpiresAt) return "API-only plan with no end date (run by PharmaGuard)";
  const day = fmtDay(org.subscriptionExpiresAt);
  if (org.billingStatus === "grace_period") return `API-only plan: the renewal payment failed (grace period; was paid until ${day})`;
  if (org.cancelAtPeriodEnd) return `API-only plan, cancelled: ends ${day}`;
  if (new Date(org.subscriptionExpiresAt).getTime() <= Date.now()) return `API-only plan ended ${day} (renewal due)`;
  return `API-only plan, paid until ${day}`;
}

function ApiClientsTab() {
  const [orgs, setOrgs] = useState<ApiClientOrg[]>([]);
  const [loading, setLoading] = useState(true);
  const [showNewOrgForm, setShowNewOrgForm] = useState(false);
  const [newOrgName, setNewOrgName] = useState("");
  const [newOrgEmail, setNewOrgEmail] = useState(""); // STEP 36g: the Owner's email
  const [newFreeUntil, setNewFreeUntil] = useState(() => daysFromToday(30)); // STEP 36g
  const [creatingOrg, setCreatingOrg] = useState(false);
  // STEP 36g: "Hand over" dialog
  const [handoverOrg, setHandoverOrg] = useState<ApiClientOrg | null>(null);
  const [handoverEmail, setHandoverEmail] = useState("");
  const [handoverUntil, setHandoverUntil] = useState("");
  const [handingOver, setHandingOver] = useState(false);
  const [expandedOrgId, setExpandedOrgId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [usage, setUsage] = useState<Record<string, number>>({});
  const [editingQuotaId, setEditingQuotaId] = useState<string | null>(null);
  const [quotaDraft, setQuotaDraft] = useState<string>("");
  const [savingQuotaId, setSavingQuotaId] = useState<string | null>(null);
  // STEP 30f: pharmacies whose plan includes API access but whose access is off
  const [eligible, setEligible] = useState<ApiEligiblePharmacy[]>([]);
  const [pharmacyToEnable, setPharmacyToEnable] = useState<string>("");
  const [enablingPharmacy, setEnablingPharmacy] = useState(false);

  const fetchOrgs = useCallback(async () => {
    setLoading(true);
    try {
      // STEP 30f: the client list no longer depends on the usage counts or the
      // list of pharmacies that could be given access — if one of those cannot
      // load, the clients are still shown and the problem is reported.
      const [orgRes, usageRes, eligibleRes] = await Promise.allSettled([
        listApiClientOrgs(),
        getMonthlyUsage(),
        listApiEligiblePharmacies(),
      ]);
      if (orgRes.status === "rejected") throw orgRes.reason;
      setOrgs(orgRes.value);
      if (usageRes.status === "fulfilled") {
        setUsage(usageRes.value);
      } else {
        setUsage({});
        const r = usageRes.reason;
        toast.error("Could not load this month's usage: " + (r instanceof Error ? r.message : String(r)));
      }
      if (eligibleRes.status === "fulfilled") {
        setEligible(eligibleRes.value);
        setPharmacyToEnable((prev) => (eligibleRes.value.some((p) => p.id === prev) ? prev : ""));
      } else {
        setEligible([]);
        const r = eligibleRes.reason;
        toast.error("Could not load pharmacies that can be given API access: " + (r instanceof Error ? r.message : String(r)));
      }
    } catch (e: unknown) {
      toast.error("Failed to load API clients: " + (e instanceof Error ? e.message : String(e)));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchOrgs(); }, [fetchOrgs]);

  const startEditQuota = (org: ApiClientOrg) => {
    setEditingQuotaId(org.id);
    setQuotaDraft(String(org.apiMonthlyQuota));
  };

  const saveQuota = async (org: ApiClientOrg) => {
    const parsed = Number(quotaDraft);
    if (!Number.isFinite(parsed) || parsed < 0) {
      toast.error("Quota must be a positive number");
      return;
    }
    setSavingQuotaId(org.id);
    try {
      await setOrgQuota(org.id, parsed);
      setOrgs((prev) => prev.map((o) => (o.id === org.id ? { ...o, apiMonthlyQuota: parsed } : o)));
      toast.success(`Monthly quota for "${org.name}" set to ${parsed}`);
      setEditingQuotaId(null);
    } catch (e: unknown) {
      toast.error("Failed to update quota: " + (e instanceof Error ? e.message : String(e)));
    } finally {
      setSavingQuotaId(null);
    }
  };

  // STEP 36g: the client's Owner and a free start, through admin_create_api_client
  const handleCreateOrg = async () => {
    const name = newOrgName.trim();
    const ownerEmail = newOrgEmail.trim().toLowerCase();
    if (!name || !ownerEmail) {
      toast.error("The client's name and its Owner's email are required");
      return;
    }
    if (!EMAIL_RE.test(ownerEmail)) {
      toast.error("Enter a valid email address for the client's Owner");
      return;
    }
    const dateProblem = freeUntilProblem(newFreeUntil);
    if (dateProblem) {
      toast.error(dateProblem);
      return;
    }
    setCreatingOrg(true);
    try {
      const paidUntil = endOfLagosDay(newFreeUntil);
      await createApiClient({ name, ownerEmail, paidUntil });
      toast.success(
        `"${name}" created on the API-only plan, free until ${fmtDay(paidUntil)}. ` +
        `Owner invite waiting for ${ownerEmail}: tell them to sign up or sign in at pharmaguardng.vercel.app with this email.`
      );
      setNewOrgName("");
      setNewOrgEmail("");
      setNewFreeUntil(daysFromToday(30));
      setShowNewOrgForm(false);
      fetchOrgs();
    } catch (e: unknown) {
      toast.error("Failed to create client: " + (e instanceof Error ? e.message : String(e)));
    } finally {
      setCreatingOrg(false);
    }
  };

  // STEP 30f: switch API access on for an existing pharmacy (its plan allows it)
  const enablePharmacyApi = async () => {
    const target = eligible.find((p) => p.id === pharmacyToEnable);
    if (!target) return;
    setEnablingPharmacy(true);
    try {
      await setOrgApiAccess(target.id, true);
      toast.success(`API access turned on for "${target.name}" — open its Keys to create one`);
      setPharmacyToEnable("");
      fetchOrgs();
    } catch (e: unknown) {
      toast.error("Failed to turn on API access: " + (e instanceof Error ? e.message : String(e)));
    } finally {
      setEnablingPharmacy(false);
    }
  };

  // STEP 36g: hand an API client over to its own Owner (or change the email of a
  // waiting invite): admin_invite_api_owner, then the free start's end date.
  const openHandover = (org: ApiClientOrg) => {
    setHandoverOrg(org);
    setHandoverEmail(org.owner.state === "invited" ? org.owner.email : "");
    const exp = org.subscriptionExpiresAt ? new Date(org.subscriptionExpiresAt) : null;
    setHandoverUntil(exp && exp.getTime() > Date.now() ? lagosDay(exp) : daysFromToday(30));
  };

  const submitHandover = async () => {
    const org = handoverOrg;
    if (!org) return;
    const ownerEmail = handoverEmail.trim().toLowerCase();
    if (!EMAIL_RE.test(ownerEmail)) {
      toast.error("Enter a valid email address for the client's Owner");
      return;
    }
    // the free start only applies on the API-only plan (on Free, the Owner subscribes)
    const setsDate = org.subscriptionTier === "api_only";
    if (setsDate) {
      const dateProblem = freeUntilProblem(handoverUntil);
      if (dateProblem) {
        toast.error(dateProblem);
        return;
      }
    }
    setHandingOver(true);
    try {
      try {
        await inviteApiClientOwner(org.id, ownerEmail);
      } catch (e: unknown) {
        toast.error("Could not send the Owner invite: " + (e instanceof Error ? e.message : String(e)));
        return;
      }
      let dateText = "";
      if (setsDate) {
        // the date shown when the dialog opened was the current end date: if it was
        // left as it is, the current end date (and time) stays exactly as it is
        const exp = org.subscriptionExpiresAt ? new Date(org.subscriptionExpiresAt) : null;
        const unchanged = !!exp && exp.getTime() > Date.now() && lagosDay(exp) === handoverUntil;
        const paidUntil = unchanged ? exp!.toISOString() : endOfLagosDay(handoverUntil);
        try {
          if (!unchanged) await setApiClientPaidUntil(org.id, paidUntil);
          dateText = ` Free until ${fmtDay(paidUntil)}.`;
        } catch (e: unknown) {
          toast.error(
            "The Owner invite was sent, but the free-until date could not be saved: " +
            (e instanceof Error ? e.message : String(e)) + ". Set it in the Pharmacies tab (Expires)."
          );
        }
      }
      toast.success(
        `Owner invite for "${org.name}" waiting for ${ownerEmail}.${dateText} ` +
        `Tell them to sign up or sign in at pharmaguardng.vercel.app with this email.`
      );
      setHandoverOrg(null);
      fetchOrgs();
    } finally {
      setHandingOver(false);
    }
  };

  const toggleAccess = async (org: ApiClientOrg) => {
    setTogglingId(org.id);
    try {
      await setOrgApiAccess(org.id, !org.apiAccessEnabled);
      setOrgs((prev) =>
        prev.map((o) => (o.id === org.id ? { ...o, apiAccessEnabled: !o.apiAccessEnabled } : o))
      );
      toast.success(`API access ${!org.apiAccessEnabled ? "enabled" : "disabled"} for "${org.name}"`);
    } catch (e: unknown) {
      toast.error("Failed to update access: " + (e instanceof Error ? e.message : String(e)));
    } finally {
      setTogglingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold">API Clients</h2>
          {/* STEP 36g: API clients now have their own Owner login */}
          <p className="text-sm text-muted-foreground">
            Pharmacies that use PharmaGuard through the API. Each gets its own Owner login
            (POS, Inventory view only, Poisons Register, Reports, Audit Trail, Settings), pays
            for the API-only plan by card each month after a free start, and its Owner adds
            Pharmacists. Pharmacies whose plan includes API access can be given keys here too.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={fetchOrgs} disabled={loading} className="gap-2">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button size="sm" onClick={() => setShowNewOrgForm((v) => !v)} className="gap-2">
            <Plus className="h-3.5 w-3.5" />
            New Client
          </Button>
        </div>
      </div>

      {showNewOrgForm && (
        <div className="rounded-xl border bg-card p-4 space-y-3">
          <h3 className="text-sm font-medium">New API Client</h3>
          {/* STEP 36g: the Owner's email (they get an Owner invite) and a free start */}
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <Label className="text-xs">Client Name</Label>
              <Input
                value={newOrgName}
                onChange={(e) => setNewOrgName(e.target.value)}
                placeholder="e.g. Reddington Hospital"
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-xs">Owner's Email</Label>
              <Input
                type="email"
                value={newOrgEmail}
                onChange={(e) => setNewOrgEmail(e.target.value)}
                placeholder="owner@client.com"
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-xs">Free Until</Label>
              <Input
                type="date"
                value={newFreeUntil}
                min={daysFromToday(1)}
                max={lastFreeDay()}
                onChange={(e) => setNewFreeUntil(e.target.value)}
                className="mt-1"
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            The client starts on the API-only plan with API access on, free until the end of
            that day (Lagos time); after that its Owner pays by card each month. The Owner
            signs up or signs in at pharmaguardng.vercel.app with this exact email, and the
            pharmacy becomes theirs. No email is sent automatically: let them know.
          </p>
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={handleCreateOrg} disabled={creatingOrg} className="gap-2">
              <Check className="h-3.5 w-3.5" />
              {creatingOrg ? "Creating…" : "Create Client"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setShowNewOrgForm(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {/* STEP 30f: give an existing pharmacy API access (its plan must allow it) */}
      {!loading && eligible.length > 0 && (
        <div className="rounded-xl border bg-card p-3 flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">
            Give a pharmacy API access (its plan includes it):
          </span>
          <Select value={pharmacyToEnable} onValueChange={setPharmacyToEnable}>
            <SelectTrigger className="h-8 w-[240px] text-xs" aria-label="Pharmacy to give API access">
              <SelectValue placeholder="Choose a pharmacy" />
            </SelectTrigger>
            <SelectContent>
              {eligible.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name} ({p.subscriptionTier})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5"
            disabled={!pharmacyToEnable || enablingPharmacy}
            onClick={enablePharmacyApi}
          >
            <KeyRound className="h-3.5 w-3.5" />
            {enablingPharmacy ? "Turning on…" : "Turn on API access"}
          </Button>
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-muted-foreground py-12 justify-center">
          <RefreshCw className="h-4 w-4 animate-spin" />
          <span>Loading API clients…</span>
        </div>
      ) : orgs.length === 0 ? (
        <div className="text-center py-12 text-muted-foreground text-sm">
          No API clients yet. Click "New Client" to provision one.
        </div>
      ) : (
        <div className="space-y-2">
          {orgs.map((org) => (
            <div key={org.id} className="rounded-xl border bg-card overflow-hidden">
              <div className="flex items-center justify-between px-4 py-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium truncate">{org.name}</span>
                    <Badge variant="outline" className="text-xs">{tierLabel(org.subscriptionTier) /* STEP 36g */}</Badge>
                    {org.isApiClient && org.subscriptionTier !== "api_only" && (
                      <Badge variant="outline" className="text-xs">API client</Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground truncate">{org.email || "No contact email"}</p>
                </div>
                <div className="flex items-center gap-4 shrink-0">
                  <div className="flex items-center gap-2">
                    <Label className="text-xs text-muted-foreground">Access</Label>
                    <Switch
                      checked={org.apiAccessEnabled}
                      disabled={togglingId === org.id}
                      onCheckedChange={() => toggleAccess(org)}
                    />
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    className="gap-1.5"
                    onClick={() => setExpandedOrgId(expandedOrgId === org.id ? null : org.id)}
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    Keys
                    {expandedOrgId === org.id ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </Button>
                </div>
              </div>
              {/* STEP 36g: the API client's plan and who it belongs to */}
              {org.isApiClient && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-3 -mt-1 text-xs">
                  <span className="text-muted-foreground">{apiClientPlanText(org)}</span>
                  {org.owner.state === "handed_over" && (
                    <span className="inline-flex items-center gap-1.5 text-emerald-400">
                      <UserCheck className="h-3.5 w-3.5" />
                      Handed over{org.owner.email ? ` to ${org.owner.email}` : ""}
                    </span>
                  )}
                  {org.owner.state === "invited" && (
                    <span className="inline-flex flex-wrap items-center gap-2 text-amber-400">
                      <Send className="h-3.5 w-3.5" />
                      Owner invite waiting for {org.owner.email} (since {fmtDay(org.owner.invitedAt)})
                      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => openHandover(org)}>
                        Change email
                      </Button>
                    </span>
                  )}
                  {org.owner.state === "pharmaguard" && (
                    <span className="inline-flex flex-wrap items-center gap-2 text-muted-foreground">
                      Not handed over yet: run by PharmaGuard
                      <Button size="sm" variant="outline" className="h-7 gap-1.5 text-xs" onClick={() => openHandover(org)}>
                        <UserCheck className="h-3.5 w-3.5" />
                        Hand over
                      </Button>
                    </span>
                  )}
                  {org.owner.state === "unknown" && (
                    <span className="text-red-400">Could not load who this client belongs to (press Refresh)</span>
                  )}
                </div>
              )}
              <div className="flex items-center justify-between px-4 pb-3 -mt-1">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span>
                    Usage this month:{" "}
                    <span className={`font-medium ${
                      (usage[org.id] ?? 0) >= org.apiMonthlyQuota ? "text-red-400" : "text-foreground"
                    }`}>
                      {usage[org.id] ?? 0}
                    </span>
                    {" / "}
                    {editingQuotaId === org.id ? (
                      <span className="inline-flex items-center gap-1 align-middle">
                        <Input
                          type="number"
                          value={quotaDraft}
                          onChange={(e) => setQuotaDraft(e.target.value)}
                          className="h-6 w-20 text-xs px-1.5 py-0"
                          min={0}
                        />
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-1.5"
                          disabled={savingQuotaId === org.id}
                          onClick={() => saveQuota(org)}
                        >
                          <Check className="h-3 w-3" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-1.5"
                          onClick={() => setEditingQuotaId(null)}
                        >
                          ✕
                        </Button>
                      </span>
                    ) : (
                      <button
                        className="underline decoration-dotted underline-offset-2 hover:text-foreground"
                        onClick={() => startEditQuota(org)}
                        title="Click to edit monthly quota"
                      >
                        {org.apiMonthlyQuota}/mo
                      </button>
                    )}
                  </span>
                </div>
              </div>
              {expandedOrgId === org.id && (
                <div className="border-t bg-muted/20 px-4 py-4">
                  <KeyManager org={org} />
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* STEP 36g: hand an API client over to its own Owner */}
      <Dialog open={!!handoverOrg} onOpenChange={(o) => { if (!o && !handingOver) setHandoverOrg(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {handoverOrg?.owner.state === "invited" ? "Change the Owner's email" : "Hand over"} "{handoverOrg?.name}"
            </DialogTitle>
            <DialogDescription>
              The Owner signs up or signs in at pharmaguardng.vercel.app with this exact email,
              and the pharmacy becomes theirs: they manage its plan, card and Pharmacists. Until
              then it stays with PharmaGuard. A waiting invite to another email is withdrawn.
              No email is sent automatically: let them know.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label className="text-xs">Owner's Email</Label>
              <Input
                type="email"
                value={handoverEmail}
                onChange={(e) => setHandoverEmail(e.target.value)}
                placeholder="owner@client.com"
                className="mt-1"
              />
            </div>
            {handoverOrg?.subscriptionTier === "api_only" ? (
              <div>
                <Label className="text-xs">Free Until</Label>
                <Input
                  type="date"
                  value={handoverUntil}
                  min={daysFromToday(1)}
                  max={lastFreeDay()}
                  onChange={(e) => setHandoverUntil(e.target.value)}
                  className="mt-1"
                />
                <p className="text-xs text-muted-foreground mt-1">
                  The API-only plan stays free until the end of this day (Lagos time); after
                  that the Owner pays by card each month.
                </p>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                This client is on Free: after taking over, its Owner subscribes to the API-only
                plan in Settings &gt; Plan &amp; Billing.
              </p>
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" size="sm" disabled={handingOver} onClick={() => setHandoverOrg(null)}>
              Cancel
            </Button>
            <Button size="sm" className="gap-1.5" disabled={handingOver} onClick={submitHandover}>
              <Send className="h-3.5 w-3.5" />
              {handingOver ? "Sending…" : "Send Owner invite"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ── Key Manager ──────────────────────────────────────────────────────────────
// Inline panel (not a modal) shown under an expanded API client row.
// Handles listing, creating and revoking keys for one org.
// STEP 36k-2: no more "Reactivate". Since Step 36k a pharmacy's Owner revokes
// its own keys (usually because a key leaked or a system was retired) and is
// told this cannot be undone; the database now refuses to switch any revoked
// key back on (trigger api_keys_keep_revoked). A new key is created instead.
// Because revoking is final, Revoke now asks first.
function KeyManager({ org }: { org: ApiClientOrg }) {
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [showNewKeyForm, setShowNewKeyForm] = useState(false);
  const [newKeyName, setNewKeyName] = useState("");
  const [selectedScopes, setSelectedScopes] = useState<ApiScope[]>([]);
  const [creating, setCreating] = useState(false);
  const [revealedKey, setRevealedKey] = useState<{ raw: string; prefix: string } | null>(null);
  const [busyKeyId, setBusyKeyId] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<ApiKey | null>(null); // STEP 36k-2: confirm first

  const fetchKeys = useCallback(async () => {
    setLoading(true);
    try {
      const data = await listApiKeys(org.id);
      setKeys(data);
    } catch (e: unknown) {
      toast.error("Failed to load keys: " + (e instanceof Error ? e.message : String(e)));
    } finally {
      setLoading(false);
    }
  }, [org.id]);

  useEffect(() => { fetchKeys(); }, [fetchKeys]);

  const toggleScope = (scope: ApiScope) => {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]
    );
  };

  const handleCreateKey = async () => {
    if (!newKeyName.trim()) {
      toast.error("Key name is required (e.g. \"Production\", \"Staging\")");
      return;
    }
    if (selectedScopes.length === 0) {
      toast.error("Select at least one scope");
      return;
    }
    // STEP 30f: "Set cost prices" is only used by the product routes
    if (selectedScopes.includes("margins:write") && !selectedScopes.includes("inventory:write")) {
      toast.error("\"Set cost prices\" (margins:write) only works together with \"Add / change products\" (inventory:write)");
      return;
    }
    setCreating(true);
    try {
      const created = await createApiKey({
        orgId: org.id,
        name: newKeyName.trim(),
        scopes: selectedScopes,
      });
      setRevealedKey({ raw: created.rawKey, prefix: created.keyPrefix });
      setNewKeyName("");
      setSelectedScopes([]);
      setShowNewKeyForm(false);
      fetchKeys();
    } catch (e: unknown) {
      toast.error("Failed to create key: " + (e instanceof Error ? e.message : String(e)));
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (key: ApiKey) => {
    setBusyKeyId(key.id);
    try {
      await revokeApiKey(key.id);
      toast.success(`"${key.name}" revoked — it no longer works`);
      fetchKeys();
    } catch (e: unknown) {
      toast.error("Failed to revoke: " + (e instanceof Error ? e.message : String(e)));
    } finally {
      setBusyKeyId(null);
      setRevokeTarget(null); // STEP 36k-2
    }
  };

  const copyRevealedKey = () => {
    if (!revealedKey) return;
    navigator.clipboard.writeText(revealedKey.raw);
    toast.success("Key copied to clipboard");
  };

  return (
    <div className="space-y-3">
      {/* Revealed raw key — shown once, dismissible */}
      {revealedKey && (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 space-y-2">
          <p className="text-xs text-emerald-300 font-medium">
            Copy this key now — it will not be shown again. Only the prefix ({revealedKey.prefix}…) is stored for display.
          </p>
          <div className="flex items-center gap-2">
            <code className="flex-1 text-xs bg-background/60 rounded px-2 py-1.5 break-all">
              {revealedKey.raw}
            </code>
            <Button size="sm" variant="outline" className="gap-1.5 shrink-0" onClick={copyRevealedKey}>
              <Copy className="h-3.5 w-3.5" />
              Copy
            </Button>
          </div>
          <Button size="sm" variant="ghost" onClick={() => setRevealedKey(null)}>
            Dismiss
          </Button>
        </div>
      )}

      <div className="flex items-center justify-between">
        <h4 className="text-sm font-medium text-muted-foreground">Keys for {org.name}</h4>
        <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setShowNewKeyForm((v) => !v)}>
          <Plus className="h-3.5 w-3.5" />
          New Key
        </Button>
      </div>

      {showNewKeyForm && (
        <div className="rounded-lg border bg-background p-3 space-y-3">
          <div>
            <Label className="text-xs">Key Name</Label>
            <Input
              value={newKeyName}
              onChange={(e) => setNewKeyName(e.target.value)}
              placeholder="e.g. Production"
              className="mt-1"
            />
          </div>
          <div>
            <Label className="text-xs">Scopes</Label>
            {/* STEP 30f: plain-English label and hint for every permission; the two
                profit permissions are highlighted and never ticked by default */}
            <div className="mt-1.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {ALL_SCOPES.map((scope) => {
                const info = SCOPE_INFO[scope];
                return (
                  <label
                    key={scope}
                    className={`flex items-start gap-2 text-xs rounded border px-2 py-1.5 cursor-pointer hover:bg-muted/40 ${
                      info.sensitive ? "border-amber-500/40 bg-amber-500/5" : ""
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={selectedScopes.includes(scope)}
                      onChange={() => toggleScope(scope)}
                      className="accent-primary mt-0.5"
                    />
                    <span className="min-w-0">
                      <span className="font-medium">{info.label}</span>{" "}
                      <code className="text-[10px] text-muted-foreground">{scope}</code>
                      {info.sensitive && <Lock className="inline h-3 w-3 ml-1 text-amber-400" />}
                      <span className="block text-[11px] text-muted-foreground">{info.hint}</span>
                    </span>
                  </label>
                );
              })}
            </div>
            <p className="text-[11px] text-muted-foreground mt-1.5">
              Give only what this client needs. Cost and profit stay hidden unless you tick
              "See cost &amp; profit".
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={handleCreateKey} disabled={creating} className="gap-2">
              <Check className="h-3.5 w-3.5" />
              {creating ? "Generating…" : "Generate Key"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setShowNewKeyForm(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-muted-foreground py-6 justify-center text-sm">
          <RefreshCw className="h-3.5 w-3.5 animate-spin" />
          Loading keys…
        </div>
      ) : keys.length === 0 ? (
        <p className="text-xs text-muted-foreground py-4 text-center">No keys yet for this client.</p>
      ) : (
        <div className="space-y-1.5">
          {keys.map((key) => (
            <div
              key={key.id}
              className="flex items-center justify-between rounded-lg border bg-background px-3 py-2 text-xs"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{key.name}</span>
                  <code className="text-muted-foreground">{key.keyPrefix}…</code>
                  {key.isActive && !key.revokedAt ? ( /* STEP 36k-2: + revokedAt */
                    <Badge className="text-xs bg-emerald-500/15 text-emerald-400 border-emerald-500/30 border">
                      active
                    </Badge>
                  ) : (
                    <Badge className="text-xs bg-red-500/15 text-red-400 border-red-500/30 border">
                      revoked
                    </Badge>
                  )}
                </div>
                <div className="text-muted-foreground mt-1 flex flex-wrap gap-1">
                  {key.scopes.map((s) => (
                    <span
                      key={s}
                      className={`rounded px-1.5 py-0.5 ${
                        SCOPE_INFO[s]?.sensitive ? "bg-amber-500/15 text-amber-400" : "bg-muted" // STEP 30f
                      }`}
                    >
                      {s}
                    </span>
                  ))}
                </div>
                <p className="text-muted-foreground mt-1">
                  Created {new Date(key.createdAt).toLocaleDateString()}
                  {key.lastUsedAt ? ` · Last used ${new Date(key.lastUsedAt).toLocaleDateString()}` : " · Never used"}
                </p>
              </div>
              <div className="shrink-0 ml-2">
                {key.isActive && !key.revokedAt ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 gap-1.5 text-red-400 hover:text-red-300 hover:bg-red-500/10"
                    disabled={busyKeyId === key.id}
                    onClick={() => setRevokeTarget(key) /* STEP 36k-2: asks first */}
                  >
                    <Ban className="h-3.5 w-3.5" />
                    Revoke
                  </Button>
                ) : (
                  /* STEP 36k-2: a revoked key stays revoked (no Reactivate) */
                  <span className="text-muted-foreground" title="A revoked key cannot be switched back on. Create a new key instead.">
                    {key.revokedAt ? `Revoked ${new Date(key.revokedAt).toLocaleDateString()}` : "Switched off"}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* STEP 36k-2: revoking is final, so confirm first */}
      <AlertDialog open={!!revokeTarget} onOpenChange={(o) => { if (!o && !busyKeyId) setRevokeTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke "{revokeTarget?.name}" for {org.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Any system using this key stops working with PharmaGuard NG at once. A revoked key
              cannot be switched back on; create a new key if the client needs one.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={!!busyKeyId}>Keep the key</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              disabled={!!busyKeyId}
              onClick={() => { if (revokeTarget) void handleRevoke(revokeTarget); }}
            >
              {busyKeyId ? "Revoking…" : "Revoke key"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
