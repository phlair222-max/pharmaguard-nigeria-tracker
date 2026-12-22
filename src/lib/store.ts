import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"; // STEP 36j: + useCallback, useEffect, useRef, useState (useLiveRefresh); STEP 37d-2: + useMemo
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { canSeeMargins } from "@/lib/permissions";

export type Product = {
  id: string;
  name: string;
  generic: string;
  nafdac: string;
  batch: string;
  expiry: string;
  quantity: number;
  reorderLevel: number;
  reorderQuantity: number;
  packSize: string;
  lastRestocked?: string;
  costPrice: number | null;
  sellingPrice: number;
  supplier: string;
  supplierId?: string;
  category: string;
  description?: string;
  controlled?: boolean;
  barcode?: string;
  nemlDrugId?: string;
  itemType?: "pharmaceutical" | "non_pharmaceutical";
  active?: boolean;
  // FIX (shelf location): structured as Aisle / Shelf / Bin rather than a
  // single free-text field — sortable/filterable independently, and
  // extensible later (e.g. a branch/zone layer for multi-branch pharmacies)
  // without reworking the shape. All three optional — location tracking is
  // opt-in per product.
  shelfAisle?: string;
  shelfShelf?: string;
  shelfBin?: string;
  // STEP 16b (Nov 2026): needed for the NAFDAC disposal inventory
  // (ENF-GDL-001-00 asks for manufacturer name and address, and country of
  // source if imported). Both optional. Database columns added in Step 16a.
  manufacturer?: string;
  countryOfSource?: string;
  // STEP 37d-5b: only on the copies the screens show (branchView), never saved.
  //   carried         false = not in the chosen branch's product list (Inventory's "All products")
  //   sharedPrice     the product's own price, when the branch has a price of its own (then in sellingPrice)
  //   stockSellValue  "All branches" with branch prices: each branch's stock at that branch's price
  carried?: boolean;
  sharedPrice?: number;
  stockSellValue?: number;
};

// STEP 14b-2: `id` is the sale line's database id (used to attach its cost);
// `cost` is only present for users allowed to see margins.
export type SaleItem = { id?: string; productId: string; name: string; qty: number; price: number; cost?: number };
export type Sale = {
  id: string;
  items: SaleItem[];
  total: number;
  // STEP 14b-2: null = not visible to this user (no margin access). The
  // database works out profit itself (Step 14a); the app only displays it.
  profit: number | null;
  payment: "Cash" | "POS" | "Bank Transfer" | "Mobile Money";
  cashier: string;
  customer?: string;
  createdAt: string;
  syncStatus?: "synced" | "pending";
  // STEP 29: set when the database refused this sale while syncing (not a
  // network problem). The sale stays queued and later sales still sync.
  syncError?: string;
  // STEP 37d-2: the branch the sale came out of. Empty on sales from before
  // branches (and on offline sales from older app versions) = the Main branch.
  branchId?: string | null;
} & UnsentOwner;

// STEP 29: who recorded an unsent sale / register entry. Unsent records are
// kept on the device through logout and only ever upload for this person.
export type UnsentOwner = {
  ownerUid?: string;
  ownerOrgId?: string;
  ownerName?: string;
};

export type AuditEntry = {
  id: string;
  user: string;
  action: string;
  target: string;
  detail?: string;
  at: string;
  // STEP 37d-3b: the branch the entry is about (empty = the Main branch)
  branchId?: string | null;
};

export type User = {
  username: string;
  // STEP 29: the signed-in account's id (labels unsent records).
  userId?: string;
  role?: "Admin" | "Pharmacist";
  organizationId?: string;
  memberRole?: "Owner" | "Pharmacist" | "Cashier";
  canViewMargins?: boolean;
  subscriptionTier?: string;
  subscriptionExpiresAt?: string | null;
  billingStatus?: "active" | "grace_period";
  gracePeriodStartedAt?: string | null;
  // STEP 35e: the Owner cancelled; the plan stays until subscriptionExpiresAt
  cancelAtPeriodEnd?: boolean;
  // STEP 36f: an API client (uses PharmaGuard through the API): limited pages,
  // Pharmacists only, products view only, pays for the API-only plan only
  isApiClient?: boolean;
};

export type PlanConfig = {
  tier: string;
  displayName: string;
  priceMonthly: number;
  maxProducts: number;
  maxStaff: number;
  maxSalesHistoryDays: number;
  canAiForecast: boolean;
  canPoisonsRegister: boolean;
  canReports: boolean;
  canSuppliers: boolean;
  canAuditTrail: boolean;
  canApiAccess: boolean;
  canDisposalReport: boolean;
  maxBranches: number; // STEP 37d-4: open branches the plan allows, the Main branch included (-1 = no limit)
  branchPriceMonthly: number | null; // STEP 37f-3d: monthly price of each open branch beyond maxBranches (null = none sold)
};

export type ControlledDispense = {
  id: string;
  productId: string;
  productName: string;
  batch: string;
  quantity: number;
  amount: number;
  patientName: string;
  patientPhone?: string;
  prescriber: string;
  prescriberRegNo?: string;
  prescriptionRef: string;
  cashier: string;
  at: string;
  syncStatus?: "synced" | "pending";
  // STEP 19b: the sale this register entry belongs to (Option B). Entries
  // made before Step 19 have none ("Not linked").
  saleId?: string | null;
  // STEP 20b: a Cashier's entry carries the pharmacist authorization returned
  // by verify_pharmacist_pin (one sale only). Owner/Pharmacist entries have none.
  authorizationId?: string | null;
  // STEP 20b: who authorized the entry (filled in by the database).
  authorizedByName?: string | null;
  // STEP 31d: an entry sent through the API from the pharmacy's own till
  // (POST /poison_register) has no PharmaGuard sale. It carries that till's
  // receipt number and, when the client sent it, the time of sale. Shown on
  // the Poisons Register; never written by the app.
  externalSaleRef?: string | null;
  soldAt?: string | null;
  // STEP 19b: set when the database refused this entry while syncing (not a
  // network problem). The entry stays queued and is shown as needing attention.
  syncError?: string;
  // STEP 37d-2: the branch whose register the entry is in (empty = the Main
  // branch). An entry linked to a sale is always in its sale's branch.
  branchId?: string | null;
} & UnsentOwner;

export type LoginActivity = {
  id: string;
  username: string;
  at: string;
  device: string;
  status: "success" | "failed";
};

export type Credential = { username: string; passwordHash: string };

export type Supplier = {
  id: string;
  name: string;
  contactPerson?: string;
  phone?: string;
  email?: string;
  address?: string;
  notes?: string;
  // STEP 12b: false = archived (hidden from the Suppliers list, record kept
  // because products refer to it). Missing/undefined is treated as active.
  active?: boolean;
};

// STEP 37d-2: a pharmacy's branch (premises) and one product's stock in one
// branch. Stock, reorder level and quantity, shelf location and last-restocked
// date are kept per branch; the product list itself is shared by all branches.
export type Branch = {
  id: string;
  name: string;
  isMain: boolean;
  status: "open" | "closed";
  address?: string;
  phone?: string;
  premiseLicense?: string;
  // STEP 37e-4b: the branch's Superintendent Pharmacist (the pharmacist in
  // charge of the premises) and their PCN registration number. The Main
  // branch's pharmacist is the pharmacy's Pharmacist-in-Charge (settings.ownerName).
  pharmacistName?: string;
  pharmacistRegNo?: string;
};
export type BranchStock = {
  quantity: number;
  reorderLevel: number | null;
  reorderQuantity: number | null;
  shelfAisle?: string;
  shelfShelf?: string;
  shelfBin?: string;
  lastRestocked?: string;
  // STEP 37d-5b: this branch's own selling price, set by the Owner (empty = the product's price)
  sellingPrice?: number | null;
};
// STEP 37e-2: stock moved from one branch to another (stock_transfers, Step 37e-1).
// Sent (the stock leaves the sending branch and is on the way), then received
// (what arrived goes into the receiving branch) or cancelled (it goes back).
export type TransferStatus = "in_transit" | "received" | "cancelled";
export type TransferItem = {
  productId: string;
  productName: string;
  batch?: string;
  expiry?: string;
  controlled: boolean;
  qtySent: number;
  qtyReceived: number | null;   // null until received
};
export type StockTransfer = {
  id: string;
  number: number;               // TR-0001, TR-0002, ... (transferLabel)
  fromBranchId: string;
  toBranchId: string;
  status: TransferStatus;
  hasControlled: boolean;
  note?: string;
  sentByName?: string;
  sentAt: string;
  receivedByName?: string;
  receivedAt?: string;
  receiveNote?: string;
  cancelledByName?: string;
  cancelledAt?: string;
  cancelReason?: string;
  items: TransferItem[];
};
export const transferLabel = (n: number) => `TR-${String(n).padStart(4, "0")}`;
// STEP 37d-2: the Owner's view of all branches together (totals). Selling and
// changing stock always need one branch.
export const ALL_BRANCHES = "all";
// STEP 37d-2: a change to one product's stock in one branch (change_branch_stock)
export type StockChange = {
  productId: string;
  quantity?: number;
  quantityChange?: number;
  expectedQuantity?: number;
  reorderLevel?: number | null;
  reorderQuantity?: number | null;
  shelfAisle?: string | null;
  shelfShelf?: string | null;
  shelfBin?: string | null;
  lastRestocked?: string | null;
};
export type StockResult = { ok: true; error?: undefined } | { ok: false; error: string };

export type PharmacySettings = {
  name: string;
  address: string;
  phone: string;
  email?: string;
  premiseLicense?: string;
  logo?: string;
  ownerPhoto?: string;
  ownerName?: string;
  vatEnabled?: boolean;
  vatRate?: number;
};

type DB = {
  products: Product[];
  sales: Sale[];
  audit: AuditEntry[];
  user: User | null;
  suppliers: Supplier[];
  settings: PharmacySettings;
  controlledDispense: ControlledDispense[];
  loginActivity: LoginActivity[];
  credentials: Credential[];
  plan: PlanConfig | null;
  // STEP 19b: the Free plan's own settings, used when a paid subscription
  // has expired (instead of "no plan at all", which switched every feature off).
  freePlan: PlanConfig | null;
  extendedSalesLoaded: boolean;
  authReady: boolean;
  isOffline: boolean;
  // STEP 29: unsent records on this device that belong to ANOTHER account
  // (shown as a notice; they upload when that person signs in here).
  heldForOthers: { count: number; names: string[] };
  // STEP 37d-2: the pharmacy's branches, the ones this person may use, the
  // stock in those branches (branch id -> product id -> stock) and the branch
  // chosen at the top of the screen on this device (ALL_BRANCHES = all of them,
  // Owner only; "" = not known yet).
  branches: Branch[];
  myBranchIds: string[];
  branchStock: Record<string, Record<string, BranchStock>>;
  selectedBranch: string;
  branchesLoaded: boolean;
  // STEP 37e-2: stock transfers this person may see (read from the server
  // only; not kept on the device)
  transfers: StockTransfer[];
  transfersLoaded: boolean;
  transfersFailed: boolean;     // STEP 37e-3: the last attempt to read them failed
};

const KEY = "pharmaguard_db_v3";

// ── STEP 29: unsent records survive logout ────────────────────────────────
// Logging out (or a sign-in ending by itself) used to delete everything this
// device held — including sales and Poisons Register entries that had not
// reached the server yet. Now those unsent records are moved to their own
// storage entry ("parked"), labelled with the person and pharmacy that
// recorded them, and are brought back and uploaded only when that SAME person
// signs in on this device again. Nothing is ever uploaded under someone else.
const UNSENT_KEY = "pharmaguard_unsent_v1";
type Parked = { sales: Sale[]; dispenses: ControlledDispense[] };

// STEP 36j: result of refreshRegister() / refreshAudit() (see below)
export type RefreshResult = { ok: boolean; error?: { message: string; code?: string } };

function readParked(): Parked {
  const empty: Parked = { sales: [], dispenses: [] };
  if (typeof window === "undefined") return empty;
  const raw = localStorage.getItem(UNSENT_KEY);
  if (!raw) return empty;
  try {
    const p = JSON.parse(raw);
    return {
      sales: Array.isArray(p?.sales) ? p.sales : [],
      dispenses: Array.isArray(p?.dispenses) ? p.dispenses : [],
    };
  } catch {
    // Never lose it: keep the unreadable text aside for support.
    try { localStorage.setItem(`${UNSENT_KEY}_unreadable_${Date.now()}`, raw); } catch { /* storage full */ }
    return empty;
  }
}

// Returns false if the browser refused to save (storage full / blocked).
function writeParked(p: Parked): boolean {
  try {
    if (!p.sales.length && !p.dispenses.length) localStorage.removeItem(UNSENT_KEY);
    else localStorage.setItem(UNSENT_KEY, JSON.stringify(p));
    return true;
  } catch (e) {
    console.error("[unsent] could not save the unsent-records list:", e);
    return false;
  }
}

function mergeById<T extends { id: string }>(base: T[], add: T[]): T[] {
  const m = new Map<string, T>();
  for (const x of base) m.set(x.id, x);
  for (const x of add) m.set(x.id, x); // the newer copy wins
  return [...m.values()];
}

// Does this unsent record belong to the person signed in now?
function ownedBy(
  x: UnsentOwner & { cashier?: string },
  uid: string, orgId: string, email: string | undefined,
): boolean {
  if (!x.ownerUid && !x.ownerOrgId && !x.ownerName) {
    // Recorded before Step 29 (no label). Logging out used to delete these,
    // so they can only belong to the person signed in when they were made.
    return !!email && x.cashier === email;
  }
  if (x.ownerOrgId && x.ownerOrgId !== orgId) return false;
  if (x.ownerUid) return x.ownerUid === uid;
  return !!email && x.ownerName === email;
}

function summarizeHeld(p: Parked): { count: number; names: string[] } {
  const all = [...p.sales, ...p.dispenses];
  const names = [...new Set(all.map((x) => x.ownerName || x.cashier || "an unknown account"))];
  return { count: all.length, names };
}

const SALES_HYDRATE_DAYS = 90;
function salesCutoffISO(): string {
  return new Date(Date.now() - SALES_HYDRATE_DAYS * 86400000).toISOString();
}

// STEP 14b-2: sales are read WITHOUT profit and line cost. Those columns are
// locked in the database (Step 14b-3); the Owner and staff with margin
// access get them from get_sale_margins(), which checks permission first.
const SALES_SELECT =
  "id, user_id, total, payment, cashier, customer, created_at, organization_id, branch_id, " + // STEP 37d-2: + branch_id
  "sale_items(id, sale_id, product_id, name, qty, price)";

type MarginRow = { sale_id: string; profit: number | null; item_costs: Record<string, number | null> | null };

// Returns null when this user may not see margins (nothing to merge), or
// when the request fails (figures simply stay hidden; logged for support).
async function fetchMargins(since: string | null): Promise<Map<string, MarginRow> | null> {
  if (!canSeeMargins(db.user)) return null;
  const { data, error } = await (supabase.rpc as any)("get_sale_margins", { p_since: since });
  if (error) {
    console.error("[margins] get_sale_margins failed:", error.message);
    return null;
  }
  const m = new Map<string, MarginRow>();
  for (const r of (data || []) as MarginRow[]) m.set(r.sale_id, r);
  return m;
}

function applyMargins(sales: Sale[], margins: Map<string, MarginRow> | null): Sale[] {
  if (!margins) return sales;
  return sales.map((s) => {
    const m = margins.get(s.id);
    if (!m) return s;
    return {
      ...s,
      profit: m.profit != null ? Number(m.profit) : null,
      items: s.items.map((it) => {
        const c = it.id && m.item_costs ? m.item_costs[it.id] : undefined;
        return c != null ? { ...it, cost: Number(c) } : it;
      }),
    };
  });
}

const SALE_WRITE_TIMEOUT_MS = 15000;
// STEP 29b: longest the till waits to learn who is signed in before treating
// the sale as offline (see supabasePush._quickContext).
const CONTEXT_TIMEOUT_MS = 4000;
function withTimeout<T>(promise: PromiseLike<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Request timed out — weak or no connection")), ms);
    Promise.resolve(promise).then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); },
    );
  });
}

// STEP 37d-4: a branch's details as the Owner types them (Settings → Branches)
// STEP 37e-4b: + the Superintendent Pharmacist (name, PCN registration number)
export type BranchDetails = { name: string; address?: string; phone?: string; premiseLicense?: string; pharmacistName?: string; pharmacistRegNo?: string };
// STEP 37d-4: runs one branch change. With no answer from the server it is not
// known whether the change was made, so the branches are read again and the
// Owner is asked to check the list before trying again (never to repeat it blindly).
async function branchCall<T extends { ok: boolean }>(fn: () => Promise<T | { ok: false; error: string }>, done: string): Promise<T | { ok: false; error: string }> {
  try {
    return await fn();
  } catch (e: any) {
    if (isNetworkErrorMessage(e?.message)) {
      void store.reloadBranches().catch(() => {});
      return { ok: false, error: `No answer from the server (slow or no connection), so it is not known whether the change was ${done}. Wait a moment, check the list, and try again only if it is not there.` };
    }
    return { ok: false, error: e?.message || "The change was not saved" };
  }
}
function isNetworkErrorMessage(msg: string | undefined | null): boolean {
  if (!msg) return true;
  return /fetch|network|timed out|timeout|offline|ENOTFOUND|Failed to fetch/i.test(msg);
}

// ── STEP 37f-3d: extra branches ──────────────────────────────────────────
export type ExtraBranchQuote = {
  included: number;            // open branches the plan includes (-1 = no limit)
  open: number;                // open now
  extraNow: number;            // open beyond the plan (charged with the monthly bill)
  nextIsExtra: boolean;        // one more open branch would be extra
  sellsExtra: boolean;         // the plan sells extra branches
  priceMonthly: number | null; // ₦ a month for each extra branch
  amountKobo: number | null;   // the first payment for one more: the days until the next billing date
  days: number | null;
  billingDate: string | null;  // the next billing date (null = none: a full month)
};
export type BranchPaymentStart = {
  status: "activated" | "pending_payment" | "charge_failed" | "no_payment_needed" | "amount_changed" | "error";
  error?: string;
  amountKobo?: number;
  days?: number;
  billingDate?: string | null;
  checkout?: { amount: number; metadata: Record<string, unknown> };
};
export type BillingSummary = {
  planKobo: number; extraSeats: number; seatKobo: number;
  includedBranches: number; openBranches: number; extraBranches: number; branchKobo: number;
  totalKobo: number; problem: string | null;
};

// ── STEP 37d-2: branches ─────────────────────────────────────────────────
const today = () => new Date().toISOString().slice(0, 10);
function rowToBranch(r: any): Branch {
  return {
    id: r.id, name: r.name, isMain: r.is_main === true, status: r.status === "closed" ? "closed" : "open",
    address: r.address || undefined, phone: r.phone || undefined, premiseLicense: r.premise_license || undefined,
    pharmacistName: r.pharmacist_name || undefined, pharmacistRegNo: r.pharmacist_reg_no || undefined, // STEP 37e-4b
  };
}
function rowToBranchStock(r: any): BranchStock {
  return {
    quantity: Number(r.quantity) || 0,
    reorderLevel: r.reorder_level ?? null,
    reorderQuantity: r.reorder_quantity ?? null,
    shelfAisle: r.shelf_aisle || undefined,
    shelfShelf: r.shelf_shelf || undefined,
    shelfBin: r.shelf_bin || undefined,
    lastRestocked: r.last_restocked || undefined,
    sellingPrice: r.selling_price != null && Number.isFinite(Number(r.selling_price)) ? Number(r.selling_price) : null, // STEP 37d-5b
  };
}
const BRANCH_PAGE = 1000; // the most rows the server returns per request
const BRANCH_MAX_PAGES = 50;
// Reads the pharmacy's branches, the ones this person may use (my_branch_ids)
// and the stock in them (the database only returns branches this person may
// use). null = could not load (the screens then keep what they had).
async function fetchBranchData(orgId: string): Promise<{ branches: Branch[]; myIds: string[]; stock: Record<string, Record<string, BranchStock>> } | null> {
  try {
    const [bR, mR] = await Promise.all([
      (supabase.from as any)("branches").select("id, name, is_main, status, address, phone, premise_license, pharmacist_name, pharmacist_reg_no") // STEP 37e-4b: + pharmacist
        .eq("organization_id", orgId).order("is_main", { ascending: false }).order("name"),
      (supabase.rpc as any)("my_branch_ids"),
    ]);
    if (bR.error || mR.error) {
      console.error("[branches] could not load:", bR.error?.message || mR.error?.message);
      return null;
    }
    const stock: Record<string, Record<string, BranchStock>> = {};
    for (let page = 0; page < BRANCH_MAX_PAGES; page++) {
      const from = page * BRANCH_PAGE;
      const { data, error } = await (supabase.from as any)("branch_stock")
        .select("branch_id, product_id, quantity, reorder_level, reorder_quantity, shelf_aisle, shelf_shelf, shelf_bin, last_restocked, selling_price") // STEP 37d-5b: + selling_price
        .eq("organization_id", orgId).order("branch_id").order("product_id").range(from, from + BRANCH_PAGE - 1);
      if (error) { console.error("[branches] could not load stock:", error.message); return null; }
      for (const r of data || []) (stock[r.branch_id] ||= {})[r.product_id] = rowToBranchStock(r);
      if (!data || data.length < BRANCH_PAGE) break;
    }
    const myIds = ((mR.data || []) as any[]).map((x) => (typeof x === "string" ? x : x?.my_branch_ids ?? x?.id)).filter(Boolean);
    const branches: Branch[] = (bR.data || []).map(rowToBranch);
    for (const b of branches) stock[b.id] ||= {}; // a branch with no stock yet shows 0 (not the totals)
    return { branches, myIds, stock };
  } catch (e: any) {
    console.error("[branches] could not load:", e?.message);
    return null;
  }
}
// STEP 37d-5b: each branch shows only its own product list when the pharmacy
// has more than one open branch (as the branch picker); with one open branch
// everything is shown, as before
function severalOpen(branches: Branch[]): boolean {
  return branches.filter((b) => b.status === "open").length > 1;
}
// The open branches this person may use (the Owner: all open branches).
function usableBranches(branches: Branch[], myIds: string[]): Branch[] {
  return branches.filter((b) => b.status === "open" && myIds.includes(b.id));
}
// Which branch the screens show: the one chosen on this device if it is still
// usable; otherwise all branches for an Owner with several, else the Main
// branch, else the person's first branch ("" = none).
function pickBranch(selected: string, branches: Branch[], myIds: string[], role: string | undefined): string {
  const mine = usableBranches(branches, myIds);
  if (role === "Owner" && mine.length > 1) {
    return selected === ALL_BRANCHES || mine.some((b) => b.id === selected) ? selected : ALL_BRANCHES;
  }
  if (mine.some((b) => b.id === selected)) return selected;
  return (mine.find((b) => b.isMain) ?? mine[0])?.id ?? "";
}
function applyBranchData(d: { branches: Branch[]; myIds: string[]; stock: Record<string, Record<string, BranchStock>> }) {
  db.branches = d.branches;
  db.myBranchIds = d.myIds;
  db.branchStock = d.stock;
  db.branchesLoaded = d.branches.length > 0;
  db.selectedBranch = pickBranch(db.selectedBranch, d.branches, d.myIds, db.user?.memberRole);
}
// The products as one branch sees them: that branch's stock, reorder level
// and quantity, shelf location and last-restocked date. All branches (or not
// loaded yet): the products as they are, with the stock of all branches added up.
// STEP 37d-5b:
//   listOnly  (a pharmacy with more than one open branch) only the products the
//             branch carries, i.e. has a stock line for. A new branch starts
//             with none; receiving stock or adding a product puts it in the list.
//   withAll   also the shared list's other products, marked carried: false and
//             shown with no stock (Inventory's "All products").
// The price is the branch's own price when the Owner set one (sharedPrice then
// keeps the product's own price). With "All branches" and branch prices,
// stockSellValue adds up each branch's stock at that branch's price.
export function branchView(products: Product[], stock: Record<string, Record<string, BranchStock>>, selected: string,
                           opts: { listOnly?: boolean; withAll?: boolean } = {}): Product[] {
  if (!selected) return products;
  if (selected === ALL_BRANCHES) return allBranchesView(products, stock);
  const rows = stock[selected];
  if (!rows) return products;
  const out: Product[] = [];
  for (const p of products) {
    const r = rows[p.id];
    if (!r) {
      if (opts.listOnly && !opts.withAll) continue;
      out.push({ ...p, quantity: 0, shelfAisle: undefined, shelfShelf: undefined, shelfBin: undefined, lastRestocked: undefined,
                 ...(opts.listOnly ? { carried: false } : {}) });
      continue;
    }
    const own = r.sellingPrice != null && Number.isFinite(r.sellingPrice);
    out.push({
      ...p,
      quantity: r.quantity,
      reorderLevel: r.reorderLevel ?? p.reorderLevel,
      reorderQuantity: r.reorderQuantity ?? p.reorderQuantity,
      shelfAisle: r.shelfAisle, shelfShelf: r.shelfShelf, shelfBin: r.shelfBin,
      lastRestocked: r.lastRestocked,
      ...(own ? { sellingPrice: r.sellingPrice as number, sharedPrice: p.sellingPrice } : {}),
    });
  }
  return out;
}
// STEP 37d-5b: "All branches". Without branch prices the totals at the shared
// price are exact, so the products are returned as they are.
function allBranchesView(products: Product[], stock: Record<string, Record<string, BranchStock>>): Product[] {
  const lists = Object.values(stock);
  if (!lists.some((rows) => Object.values(rows).some((r) => r.sellingPrice != null))) return products;
  const price = new Map(products.map((p) => [p.id, p.sellingPrice]));
  const value = new Map<string, number>();
  for (const rows of lists) {
    for (const [id, r] of Object.entries(rows)) {
      if (!price.has(id)) continue;
      value.set(id, (value.get(id) || 0) + r.quantity * (r.sellingPrice ?? price.get(id)!));
    }
  }
  return products.map((p) => (value.has(p.id) ? { ...p, stockSellValue: value.get(p.id)! } : p));
}
// STEP 37d-5b: what the stock of a product shown is worth at its selling price
export function productSellValue(p: Product): number {
  return p.stockSellValue ?? p.quantity * p.sellingPrice;
}
// Removes rows of one branch's stock (the branch no longer carries those products)
function removeBranchRows(branchId: string, ids: string[]) {
  const rows = { ...(db.branchStock[branchId] || {}) };
  for (const id of ids) delete rows[id];
  db.branchStock = { ...db.branchStock, [branchId]: rows };
}
// Changes rows of one branch's stock without changing the old objects, so the
// screens (which compare objects) see the change.
function setBranchRows(branchId: string, rows: Record<string, BranchStock>) {
  db.branchStock = { ...db.branchStock, [branchId]: { ...(db.branchStock[branchId] || {}), ...rows } };
}
// STEP 37e-2: after a transfer was sent, received or cancelled: one branch's
// new figures as the database gave them, and the products' totals with them.
// restocked: the receiving branch's last-restocked date (also the product's
// for the Main branch, as in the database).
function applyStockAfter(branchId: string, items: { product_id: string; quantity_after?: number }[], restocked?: string) {
  const branch = db.branches.find((b) => b.id === branchId);
  const rows: Record<string, BranchStock> = {};
  const delta = new Map<string, number>();
  for (const it of items) {
    if (it.quantity_after === undefined || it.quantity_after === null) continue;
    const cur = db.branchStock[branchId]?.[it.product_id] ?? { quantity: 0, reorderLevel: null, reorderQuantity: null };
    rows[it.product_id] = { ...cur, quantity: Number(it.quantity_after), ...(restocked ? { lastRestocked: restocked } : {}) };
    delta.set(it.product_id, Number(it.quantity_after) - Number(cur.quantity));
  }
  if (delta.size === 0) return;
  db.products = db.products.map((p) => {
    if (!delta.has(p.id)) return p;
    const np = { ...p, quantity: p.quantity + delta.get(p.id)! };
    return restocked && branch?.isMain ? { ...np, lastRestocked: restocked } : np;
  });
  setBranchRows(branchId, rows);
}
const TRANSFER_SELECT = "id, number, from_branch_id, to_branch_id, status, has_controlled, note, sent_by_name, sent_at, received_by_name, received_at, receive_note, cancelled_by_name, cancelled_at, cancel_reason, stock_transfer_items(product_id, product_name, batch, expiry, controlled, qty_sent, qty_received)";
function rowToTransfer(r: any): StockTransfer {
  return {
    id: r.id, number: Number(r.number), fromBranchId: r.from_branch_id, toBranchId: r.to_branch_id, status: r.status,
    hasControlled: r.has_controlled === true, note: r.note || undefined,
    sentByName: r.sent_by_name || undefined, sentAt: r.sent_at,
    receivedByName: r.received_by_name || undefined, receivedAt: r.received_at || undefined, receiveNote: r.receive_note || undefined,
    cancelledByName: r.cancelled_by_name || undefined, cancelledAt: r.cancelled_at || undefined, cancelReason: r.cancel_reason || undefined,
    items: ((r.stock_transfer_items || []) as any[]).map((i) => ({
      productId: i.product_id, productName: i.product_name, batch: i.batch || undefined, expiry: i.expiry || undefined,
      controlled: i.controlled === true, qtySent: Number(i.qty_sent), qtyReceived: i.qty_received === null || i.qty_received === undefined ? null : Number(i.qty_received),
    })).sort((a, b) => a.productName.localeCompare(b.productName)),
  };
}
// STEP 37e-2: every transfer on the way, and the 200 newest finished ones
// (the database shows each person only transfers from or to their branches)
// STEP 37e-3: + every transfer with controlled drugs, however old: they are
// lines of the Poisons Register, which must be complete (up to 5000)
const CONTROLLED_TRANSFERS_MAX = 5000;
async function fetchTransfers(): Promise<StockTransfer[] | null> {
  try {
    const [open, done, ctl] = await Promise.all([
      (supabase.from as any)("stock_transfers").select(TRANSFER_SELECT).eq("status", "in_transit").order("sent_at", { ascending: false }).limit(1000),
      (supabase.from as any)("stock_transfers").select(TRANSFER_SELECT).neq("status", "in_transit").order("sent_at", { ascending: false }).limit(200),
      (supabase.from as any)("stock_transfers").select(TRANSFER_SELECT).eq("has_controlled", true).order("sent_at", { ascending: false }).limit(CONTROLLED_TRANSFERS_MAX), // STEP 37e-3
    ]);
    if (open.error || done.error || ctl.error) { console.error("[transfers] could not load:", (open.error || done.error || ctl.error)?.message); return null; }
    // STEP 37e-3: a transfer can come back in two lists: keep it once
    const byId = new Map<string, any>();
    for (const r of [...(open.data || []), ...(done.data || []), ...(ctl.data || [])]) byId.set(r.id, r);
    return [...byId.values()].map(rowToTransfer).sort((a, b) => b.number - a.number);
  } catch (e: any) {
    console.error("[transfers] could not load:", e?.message);
    return null;
  }
}
// STEP 37e-2: only the Owner and Pharmacists work with transfers, and only in a
// pharmacy that has (or had) more than one branch
function wantsTransfers(): boolean {
  const r = db.user?.memberRole;
  return (r === "Owner" || r === "Pharmacist") && db.branches.length > 1 && !db.user?.isApiClient;
}
// STEP 37d-2: stock is only changed once the branches are loaded (otherwise
// the app cannot know which branch's stock it is)
export const BRANCHES_NOT_LOADED = "Your branches have not loaded, so stock cannot be changed right now. Reload the page (Ctrl+Shift+R) and try again.";
// Fields that belong to a branch, not to the product (changed with changeStock)
const BRANCH_FIELDS = ["quantity", "reorderLevel", "reorderQuantity", "shelfAisle", "shelfShelf", "shelfBin", "lastRestocked"] as const;
function stockChangeToJson(c: StockChange): Record<string, unknown> {
  const o: Record<string, unknown> = { product_id: c.productId };
  if (c.quantity !== undefined) o.quantity = c.quantity;
  if (c.quantityChange !== undefined) o.quantity_change = c.quantityChange;
  if (c.expectedQuantity !== undefined) o.expected_quantity = c.expectedQuantity;
  if (c.reorderLevel !== undefined) o.reorder_level = c.reorderLevel;
  if (c.reorderQuantity !== undefined) o.reorder_quantity = c.reorderQuantity;
  if (c.shelfAisle !== undefined) o.shelf_aisle = c.shelfAisle || null;
  if (c.shelfShelf !== undefined) o.shelf_shelf = c.shelfShelf || null;
  if (c.shelfBin !== undefined) o.shelf_bin = c.shelfBin || null;
  if (c.lastRestocked !== undefined) o.last_restocked = c.lastRestocked || null;
  return o;
}

const defaultSettings: PharmacySettings = {
  name: "PharmaGuard NG Pharmacy",
  address: "12 Allen Avenue, Ikeja, Lagos",
  phone: "+234 800 742 762",
  email: "info@pharmaguard.ng",
  premiseLicense: "PCN/LAG/RP/12345",
  vatEnabled: false,
  vatRate: 7.5,
};

function emptyDb(): DB {
  return {
    products: [], sales: [], audit: [], user: null, suppliers: [], settings: defaultSettings, plan: null, freePlan: null,
    extendedSalesLoaded: false,
    authReady: false,
    isOffline: typeof navigator !== "undefined" ? !navigator.onLine : false,
    heldForOthers: { count: 0, names: [] }, // STEP 29: worked out at sign-in
    branches: [], myBranchIds: [], branchStock: {}, selectedBranch: "", branchesLoaded: false, // STEP 37d-2
    transfers: [], transfersLoaded: false, transfersFailed: false, // STEP 37e-2; STEP 37e-3: + transfersFailed
    controlledDispense: [], loginActivity: [],
    credentials: [
      { username: "admin", passwordHash: hashPwd("admin") },
      { username: "pharma", passwordHash: hashPwd("pharma") },
    ],
  };
}

function hashPwd(p: string): string {
  let h = 5381;
  for (let i = 0; i < p.length; i++) h = ((h << 5) + h) ^ p.charCodeAt(i);
  return "h_" + (h >>> 0).toString(16);
}

function load(): DB {
  if (typeof window === "undefined") return emptyDb();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) {
      const empty = emptyDb();
      localStorage.setItem(KEY, JSON.stringify(empty));
      return empty;
    }
    const parsed = JSON.parse(raw) as DB;
    parsed.suppliers = parsed.suppliers || [];
    parsed.settings = parsed.settings || defaultSettings;
    if (parsed.settings.vatEnabled === undefined) parsed.settings.vatEnabled = false;
    if (parsed.settings.vatRate === undefined) parsed.settings.vatRate = 7.5;
    parsed.controlledDispense = (parsed.controlledDispense || []).map((c: ControlledDispense) => ({
      ...c, syncStatus: c.syncStatus ?? "synced",
    }));
    parsed.loginActivity = parsed.loginActivity || [];
    parsed.credentials = parsed.credentials || [];
    parsed.extendedSalesLoaded = parsed.extendedSalesLoaded || false;
    parsed.freePlan = parsed.freePlan ?? null;
    parsed.sales = (parsed.sales || []).map((s) => ({ ...s, syncStatus: s.syncStatus ?? "synced" }));
    parsed.authReady = false;
    parsed.isOffline = typeof navigator !== "undefined" ? !navigator.onLine : false;
    parsed.heldForOthers = { count: 0, names: [] }; // STEP 29: worked out at sign-in
    // STEP 37d-2: saved before branches existed -> empty until the next load
    parsed.branches = Array.isArray(parsed.branches) ? parsed.branches : [];
    parsed.myBranchIds = Array.isArray(parsed.myBranchIds) ? parsed.myBranchIds : [];
    parsed.branchStock = parsed.branchStock && typeof parsed.branchStock === "object" ? parsed.branchStock : {};
    parsed.selectedBranch = typeof parsed.selectedBranch === "string" ? parsed.selectedBranch : "";
    parsed.branchesLoaded = parsed.branchesLoaded === true && parsed.branches.length > 0;
    parsed.transfers = []; parsed.transfersLoaded = false; parsed.transfersFailed = false; // STEP 37e-2: read again from the server
    return parsed;
  } catch {
    return emptyDb();
  }
}

let db: DB = load();
const listeners = new Set<() => void>();

function sanitizeForPersist(state: DB): DB {
  return {
    ...state,
    transfers: [], transfersLoaded: false, transfersFailed: false, // STEP 37e-2: not kept on the device
    controlledDispense: state.controlledDispense.map((d) =>
      d.syncStatus === "synced" || d.syncStatus === undefined
        ? { ...d, patientName: "[synced — see cloud record]", patientPhone: undefined, prescriber: "[synced — see cloud record]", prescriberRegNo: undefined }
        : d
    ),
    sales: state.sales.map((s) =>
      s.syncStatus === "synced" || s.syncStatus === undefined
        ? { ...s, customer: undefined }
        : s
    ),
  };
}

function persist() {
  // STEP 37d-2: with branches the saved copy is bigger (stock per branch). If
  // the browser's storage is full, it is saved without the branch stock (the
  // app reloads it from the server at sign-in) instead of failing, so sales
  // waiting to be sent are still kept on this device.
  try {
    localStorage.setItem(KEY, JSON.stringify(sanitizeForPersist(db)));
  } catch (e: any) {
    try {
      localStorage.setItem(KEY, JSON.stringify({ ...sanitizeForPersist(db), branchStock: {}, branchesLoaded: false }));
      console.warn("[store] storage full: saved without the branch stock");
    } catch {
      console.error("[store] could not save on this device:", e?.message);
    }
  }
  listeners.forEach((l) => l());
}

function notify() {
  listeners.forEach((l) => l());
}

export const store = {
  get: () => db,
  subscribe(l: () => void) { listeners.add(l); return () => listeners.delete(l); },
  reset() { localStorage.removeItem(KEY); db = load(); persist(); },

  // STEP 37d-2: a new product's starting stock, reorder level and shelf go to
  // one branch (branchId; the Main branch when none is given).
  // STEP 37d-5b: in one save: the product is saved with them and with the
  // branch it was added in (added_in_branch), and the database starts it in
  // that branch's list only (before: it was saved with no stock, went into the
  // Main branch's list, and its stock was then set in the branch).
  addProduct(p: Omit<Product, "id">, branchId?: string | null) {
    const np = { ...p, id: crypto.randomUUID() };
    const main = db.branches.find((b) => b.isMain);
    const target = db.branchesLoaded ? (branchId && branchId !== ALL_BRANCHES ? branchId : main?.id) : undefined;
    const inOtherBranch = !!target && !!main && target !== main.id;
    db.products = [...db.products, np]; // its total is the stock it starts with, wherever that is (STEP 37d-2: a new list, so the screens update)
    if (target) {
      setBranchRows(target, { [np.id]: {
        quantity: np.quantity, reorderLevel: np.reorderLevel ?? null, reorderQuantity: np.reorderQuantity ?? null,
        shelfAisle: np.shelfAisle || undefined, shelfShelf: np.shelfShelf || undefined, shelfBin: np.shelfBin || undefined,
        lastRestocked: np.lastRestocked || undefined,
      } });
    }
    this.audit("Added product", np.name);
    persist();
    void supabasePush.insertProduct(np, inOtherBranch ? target : null);
    return np;
  },
  // STEP 37d-2: only the product's own details (name, prices, batch, expiry,
  // ...). Stock, reorder level and quantity, shelf and last-restocked date are
  // per branch and change with changeStock (Inventory does both when needed).
  updateProduct(id: string, patch: Partial<Product>) {
    const own: Partial<Product> = { ...patch };
    for (const k of BRANCH_FIELDS) delete (own as any)[k];
    if (Object.keys(own).length === 0) return;
    db.products = db.products.map((p) => (p ? p.id === id ? { ...p, ...own } : p : p));
    const p = db.products.find((p) => p.id === id);
    if (p) this.audit("Updated product", p.name);
    persist();
    void supabasePush.updateProduct(id, own);
  },
  async deleteProduct(id: string): Promise<
    | { ok: true; outcome: "deleted" | "archived" }
    | { ok: false; error: string }
  > {
    const p = db.products.find((p) => p.id === id);
    const result = await supabasePush.deleteOrArchiveProduct(id);
    if (!result.ok) {
      return { ok: false, error: result.error || "Could not reach server" };
    }
    if (result.outcome === "archived") {
      db.products = db.products.map((pr) => (pr.id === id ? { ...pr, active: false } : pr));
      if (p) this.audit("Archived product", p.name, "Has sales/dispense history — hidden from Inventory, preserved for records");
    } else {
      db.products = db.products.filter((pr) => pr.id !== id);
      if (p) this.audit("Deleted product", p.name);
    }
    persist();
    return { ok: true, outcome: result.outcome };
  },
  restoreProduct(id: string) {
    const p = db.products.find((p) => p.id === id);
    db.products = db.products.map((pr) => (pr.id === id ? { ...pr, active: true } : pr));
    if (p) this.audit("Restored product", p.name);
    persist();
    void supabasePush.updateProduct(id, { active: true });
  },
  // STEP 37d-2: stock is received INTO ONE BRANCH as an amount added (before:
  // the browser worked out the new total and overwrote it, so a sale made at the
  // same moment could be lost). The database records it in the Audit Trail.
  receiveStock(id: string, qty: number, branchId?: string): Promise<StockResult> {
    return this.receiveStockMany([{ productId: id, qty }], branchId, "Received stock");
  },
  // STEP 37d-2: several products at once (CSV import), in one change
  async receiveStockMany(items: { productId: string; qty: number }[], branchId?: string, reason = "Received stock"): Promise<StockResult> {
    const changes = items.filter((x) => x.qty > 0)
      .map((x): StockChange => ({ productId: x.productId, quantityChange: x.qty, lastRestocked: today() }));
    if (changes.length === 0) return { ok: true };
    for (let i = 0; i < changes.length; i += 2000) {
      const r = await this.changeStock(branchId ?? db.selectedBranch, changes.slice(i, i + 2000), reason);
      if (!r.ok) return r;
    }
    return { ok: true };
  },
  adjustStock(id: string, qty: number, reason: string, branchId?: string): Promise<StockResult> {
    return this.changeStock(branchId ?? db.selectedBranch, [{ productId: id, quantityChange: qty }], reason);
  },
  // STEP 37d-2: the one way the app changes stock: in one branch, through the
  // database (change_branch_stock), which checks who may do it, refuses a
  // change when someone sold or changed the stock meanwhile (expectedQuantity),
  // never goes below 0 and records it in the Audit Trail. All or nothing.
  // Waits for the answer: a change is not saved offline.
  async changeStock(branchId: string, changes: StockChange[], reason?: string, opts?: { quiet?: boolean }): Promise<StockResult> {
    if (!db.branchesLoaded) return { ok: false, error: BRANCHES_NOT_LOADED };
    const branch = db.branches.find((b) => b.id === branchId);
    if (!branch) return { ok: false, error: "Choose a branch at the top of the screen first." };
    if (changes.length === 0) return { ok: true };
    try {
      const { data, error } = await withTimeout(
        (supabase.rpc as any)("change_branch_stock", {
          p_branch_id: branchId, p_items: changes.map(stockChangeToJson), p_reason: reason ?? null,
        }),
        SALE_WRITE_TIMEOUT_MS,
      ) as { data: any; error: any };
      if (error) return { ok: false, error: error.message || "The change was refused" };
      const rows: Record<string, BranchStock> = {};
      for (const it of (data?.items || []) as { product_id: string; quantity_before: number; quantity_after: number }[]) {
        const c = changes.find((x) => x.productId === it.product_id);
        const cur = db.branchStock[branchId]?.[it.product_id] ?? { quantity: 0, reorderLevel: null, reorderQuantity: null };
        const next: BranchStock = { ...cur, quantity: Number(it.quantity_after) };
        if (c?.reorderLevel !== undefined) next.reorderLevel = c.reorderLevel;
        if (c?.reorderQuantity !== undefined) next.reorderQuantity = c.reorderQuantity;
        if (c?.shelfAisle !== undefined) next.shelfAisle = c.shelfAisle || undefined;
        if (c?.shelfShelf !== undefined) next.shelfShelf = c.shelfShelf || undefined;
        if (c?.shelfBin !== undefined) next.shelfBin = c.shelfBin || undefined;
        if (c?.lastRestocked !== undefined) next.lastRestocked = c.lastRestocked || undefined;
        rows[it.product_id] = next;
        // the product's total changes by what this branch's figure on this screen
        // changed by (so a figure shown before the database confirmed it, as for a
        // new product, is not counted twice)
        const delta = Number(it.quantity_after) - Number(cur.quantity);
        db.products = db.products.map((p) => {
          if (p.id !== it.product_id) return p;
          let np = { ...p, quantity: p.quantity + delta };
          // the Main branch's reorder level, shelf and last-restocked date are also the product's (as in the database)
          if (branch.isMain && c) {
            if (c.reorderLevel != null) np = { ...np, reorderLevel: c.reorderLevel };
            if (c.reorderQuantity != null) np = { ...np, reorderQuantity: c.reorderQuantity };
            if (c.shelfAisle !== undefined) np = { ...np, shelfAisle: c.shelfAisle || "" };
            if (c.shelfShelf !== undefined) np = { ...np, shelfShelf: c.shelfShelf || "" };
            if (c.shelfBin !== undefined) np = { ...np, shelfBin: c.shelfBin || "" };
            if (c.lastRestocked !== undefined) np = { ...np, lastRestocked: c.lastRestocked || undefined };
          }
          return np;
        });
      }
      setBranchRows(branchId, rows);
      persist();
      return { ok: true };
    } catch (e: any) {
      if (!opts?.quiet) console.error("[changeStock] failed:", e?.message);
      // no answer: the change may or may not have reached the database, so the
      // person is told to check the figure before trying again (not to repeat it)
      return { ok: false, error: isNetworkErrorMessage(e?.message)
        ? "No answer from the server (slow or no connection), so it is not known whether the change was saved. Wait a moment and check the stock figure before trying again."
        : (e?.message || "The change was not saved") };
    }
  },
  // STEP 37d-2: reads the latest stock, products and sales from the server now
  // (used after a stock change was refused because the stock had changed)
  async refreshNow() {
    const org = db.user?.organizationId;
    if (org) await this._syncFromServer(org);
  },
  // STEP 37d-2: one product as the chosen branch sees it (see branchView)
  // STEP 37d-5b: also a product the branch does not carry (carried: false)
  branchProduct(id: string): Product | undefined {
    return branchView(db.products, db.branchStock, db.branchesLoaded ? db.selectedBranch : "",
      { listOnly: severalOpen(db.branches), withAll: true }).find((p) => p.id === id);
  },
  // STEP 37d-5b: a branch's product list. Adds products from the shared list
  // (with no stock), or takes them off it; the database only takes off a
  // product the branch has none of, and refuses the whole change otherwise.
  // The Owner, or a Pharmacist in a branch they work in. Audit Trail.
  async setBranchProducts(branchId: string, add: string[], remove: string[]): Promise<{ ok: true; added: number; removed: number } | { ok: false; error: string }> {
    if (!db.branchesLoaded) return { ok: false, error: BRANCHES_NOT_LOADED };
    if (!db.branches.some((b) => b.id === branchId)) return { ok: false, error: "Choose a branch at the top of the screen first." };
    const a = [...new Set(add)], r = [...new Set(remove)];
    if (a.length + r.length === 0) return { ok: true, added: 0, removed: 0 };
    if (a.length + r.length > 2000) return { ok: false, error: "At most 2000 products at a time. Narrow the list with the search or the filters first." };
    try {
      const { data, error } = await withTimeout(
        (supabase.rpc as any)("set_branch_products", { p_branch_id: branchId, p_add: a, p_remove: r }),
        SALE_WRITE_TIMEOUT_MS,
      ) as { data: any; error: any };
      if (error) return { ok: false, error: error.message || "The list was not changed" };
      const rows: Record<string, BranchStock> = {};
      for (const id of a) {
        if (db.branchStock[branchId]?.[id]) continue;
        rows[id] = { quantity: 0, reorderLevel: null, reorderQuantity: null }; // as the database adds it (the product's own levels apply)
      }
      setBranchRows(branchId, rows);
      removeBranchRows(branchId, r.filter((id) => (db.branchStock[branchId]?.[id]?.quantity ?? 0) === 0));
      persist();
      return { ok: true, added: Number(data?.added) || 0, removed: Number(data?.removed) || 0 };
    } catch (e: any) {
      return { ok: false, error: isNetworkErrorMessage(e?.message)
        ? "No answer from the server (slow or no connection), so it is not known whether the list was changed. Wait a moment and check it before trying again."
        : (e?.message || "The list was not changed") };
    }
  },
  // STEP 37d-5b: a product's selling price in one branch (not the Main branch,
  // which always uses the product's own price). null, or the product's own
  // price, = back to the product's price. Owner only; the database checks it
  // and records it in the Audit Trail. Setting a price adds the product to the
  // branch's list.
  // STEP 37e-2: stock transfers between branches (Step 37e-1). The database
  // checks who is asking, the branches and the stock, and records each in the
  // Audit Trail; here the screens are updated with its answer.
  async reloadTransfers(): Promise<boolean> {
    const t = await fetchTransfers();
    // STEP 37e-3: the Poisons Register says so when they could not be read
    if (!t) { if (!db.transfersFailed) { db.transfersFailed = true; notify(); } return false; }
    // STEP 37e-3: the Poisons Register reloads them every 30 seconds: pages
    // are only told when something changed
    if (!db.transfersLoaded || db.transfersFailed || JSON.stringify(t) !== JSON.stringify(db.transfers)) {
      db.transfers = t; db.transfersLoaded = true; db.transfersFailed = false;
      notify();
    }
    return true;
  },
  async sendTransfer(fromBranchId: string, toBranchId: string, lines: { productId: string; quantity: number }[], note?: string):
      Promise<{ ok: true; id: string; number: number } | { ok: false; error: string }> {
    if (!db.branchesLoaded) return { ok: false, error: BRANCHES_NOT_LOADED };
    if (lines.length === 0) return { ok: false, error: "Choose at least one product to send" };
    try {
      const { data, error } = await withTimeout(
        (supabase.rpc as any)("send_stock_transfer", {
          p_from_branch: fromBranchId, p_to_branch: toBranchId,
          p_items: lines.map((l) => ({ product_id: l.productId, quantity: l.quantity })), p_note: note?.trim() || null,
        }),
        SALE_WRITE_TIMEOUT_MS,
      ) as { data: any; error: any };
      if (error) return { ok: false, error: error.message || "The transfer was not sent" };
      applyStockAfter(fromBranchId, data?.items || []);
      persist();
      notify();
      await this.reloadTransfers();
      return { ok: true, id: data.id, number: Number(data.number) };
    } catch (e: any) {
      return { ok: false, error: isNetworkErrorMessage(e?.message)
        ? "No answer from the server (slow or no connection), so it is not known whether the transfer was sent. Wait a moment and check the Transfers list before trying again."
        : (e?.message || "The transfer was not sent") };
    }
  },
  // received: what arrived, for every product; null = everything arrived
  async receiveTransfer(id: string, received: { productId: string; quantityReceived: number }[] | null, note?: string): Promise<StockResult> {
    if (!db.branchesLoaded) return { ok: false, error: BRANCHES_NOT_LOADED };
    const t = db.transfers.find((x) => x.id === id);
    try {
      const { data, error } = await withTimeout(
        (supabase.rpc as any)("receive_stock_transfer", {
          p_transfer_id: id,
          p_items: received ? received.map((r) => ({ product_id: r.productId, quantity_received: r.quantityReceived })) : null,
          p_note: note?.trim() || null,
        }),
        SALE_WRITE_TIMEOUT_MS,
      ) as { data: any; error: any };
      if (error) return { ok: false, error: error.message || "The transfer was not received" };
      const to = data?.to_branch_id || t?.toBranchId;
      if (to) applyStockAfter(to, data?.items || [], today()); // the date as the database sets it (its current_date)
      persist();
      notify();
      await this.reloadTransfers();
      return { ok: true };
    } catch (e: any) {
      return { ok: false, error: isNetworkErrorMessage(e?.message)
        ? "No answer from the server (slow or no connection), so it is not known whether the transfer was received. Wait a moment and check the Transfers list before trying again."
        : (e?.message || "The transfer was not received") };
    }
  },
  async cancelTransfer(id: string, reason: string): Promise<StockResult> {
    if (!db.branchesLoaded) return { ok: false, error: BRANCHES_NOT_LOADED };
    const t = db.transfers.find((x) => x.id === id);
    try {
      const { data, error } = await withTimeout(
        (supabase.rpc as any)("cancel_stock_transfer", { p_transfer_id: id, p_reason: reason.trim() }),
        SALE_WRITE_TIMEOUT_MS,
      ) as { data: any; error: any };
      if (error) return { ok: false, error: error.message || "The transfer was not cancelled" };
      const from = data?.from_branch_id || t?.fromBranchId;
      if (from) applyStockAfter(from, data?.items || []);
      persist();
      notify();
      await this.reloadTransfers();
      return { ok: true };
    } catch (e: any) {
      return { ok: false, error: isNetworkErrorMessage(e?.message)
        ? "No answer from the server (slow or no connection), so it is not known whether the transfer was cancelled. Wait a moment and check the Transfers list before trying again."
        : (e?.message || "The transfer was not cancelled") };
    }
  },
  async setBranchPrice(branchId: string, productId: string, price: number | null): Promise<StockResult> {
    if (!db.branchesLoaded) return { ok: false, error: BRANCHES_NOT_LOADED };
    const branch = db.branches.find((b) => b.id === branchId);
    if (!branch) return { ok: false, error: "Choose a branch at the top of the screen first." };
    if (branch.isMain) return { ok: false, error: "The Main branch always uses the product's own price: change the selling price itself." };
    if (price != null && (!Number.isFinite(price) || price < 0 || price > 100_000_000)) return { ok: false, error: "The price must be between 0 and 100,000,000" };
    try {
      const { data, error } = await withTimeout(
        (supabase.rpc as any)("set_branch_price", { p_branch_id: branchId, p_product_id: productId, p_price: price }),
        SALE_WRITE_TIMEOUT_MS,
      ) as { data: any; error: any };
      if (error) return { ok: false, error: error.message || "The price was not saved" };
      const saved = data?.selling_price != null ? Number(data.selling_price) : null;
      const cur = db.branchStock[branchId]?.[productId];
      setBranchRows(branchId, { [productId]: cur ? { ...cur, sellingPrice: saved } : { quantity: 0, reorderLevel: null, reorderQuantity: null, sellingPrice: saved } });
      persist();
      return { ok: true };
    } catch (e: any) {
      return { ok: false, error: isNetworkErrorMessage(e?.message)
        ? "No answer from the server (slow or no connection), so it is not known whether the price was saved. Wait a moment and check it before trying again."
        : (e?.message || "The price was not saved") };
    }
  },
  // STEP 37d-2: the branch the screens show (the picker at the top). Only a
  // branch this person may use, or all branches for an Owner with several.
  setSelectedBranch(id: string) {
    const next = pickBranch(id, db.branches, db.myBranchIds, db.user?.memberRole);
    if (next !== id || next === db.selectedBranch) return;
    db.selectedBranch = next;
    persist();
  },

  // STEP 37d-4: managing branches (the Owner, in Settings → Branches and Team).
  // The database checks who is asking and the plan's branch limit, and records
  // every change in the Audit Trail. After a change the branches are read
  // again, so the branch picker and every page show it at once.
  async reloadBranches(): Promise<boolean> {
    const org = db.user?.organizationId;
    if (!org) return false;
    const d = await fetchBranchData(org);
    if (!d) return false;
    applyBranchData(d);
    persist();
    return true;
  },
  // STEP 37f-3d: closed = it was saved closed (an extra branch: it opens once paid)
  async createBranch(b: BranchDetails): Promise<{ ok: true; id: string; closed: boolean } | { ok: false; error: string }> {
    return branchCall(async () => {
      const { data, error } = await (supabase.rpc as any)("create_branch", {
        p_name: b.name.trim(), p_address: b.address?.trim() || null, p_phone: b.phone?.trim() || null, p_premise_license: b.premiseLicense?.trim() || null,
        p_pharmacist_name: b.pharmacistName?.trim() || null, p_pharmacist_reg_no: b.pharmacistRegNo?.trim() || null, // STEP 37e-4b
      });
      if (error) return { ok: false, error: error.message || "The branch was not added" };
      await this.reloadBranches();
      return { ok: true, id: String(data), closed: db.branches.find((x) => x.id === String(data))?.status === "closed" };
    }, "added");
  },
  async updateBranch(id: string, b: BranchDetails): Promise<{ ok: true } | { ok: false; error: string }> {
    return branchCall(async () => {
      const { error } = await (supabase.rpc as any)("update_branch", {
        p_branch_id: id, p_name: b.name.trim(), p_address: b.address?.trim() || null, p_phone: b.phone?.trim() || null, p_premise_license: b.premiseLicense?.trim() || null,
        // STEP 37e-4b: the pharmacist as typed ("" removes it; left out = kept as it is)
        p_pharmacist_name: b.pharmacistName === undefined ? null : b.pharmacistName.trim(),
        p_pharmacist_reg_no: b.pharmacistRegNo === undefined ? null : b.pharmacistRegNo.trim(),
      });
      if (error) return { ok: false, error: error.message || "The branch details were not saved" };
      // the Main branch's address, phone and licence are the pharmacy's (the database changed both)
      if (db.branches.find((x) => x.id === id)?.isMain) {
        db.settings = { ...db.settings, address: b.address?.trim() || "", phone: b.phone?.trim() || "", premiseLicense: b.premiseLicense?.trim() || "",
          // STEP 37e-4b: and its pharmacist is the pharmacy's Pharmacist-in-Charge
          ...(b.pharmacistName !== undefined ? { ownerName: b.pharmacistName.trim() } : {}) };
      }
      await this.reloadBranches();
      return { ok: true };
    }, "saved");
  },
  // STEP 37f-3d: needsPayment = reopening it makes it an extra branch (database code PGB01): pay first
  async setBranchStatus(id: string, status: "open" | "closed"): Promise<{ ok: true } | { ok: false; error: string; needsPayment?: boolean }> {
    return branchCall(async () => {
      const { error } = await (supabase.rpc as any)("set_branch_status", { p_branch_id: id, p_status: status });
      if (error) return { ok: false, error: error.message || (status === "closed" ? "The branch was not closed" : "The branch was not reopened"),
                          ...(error.code === "PGB01" ? { needsPayment: true } : {}) };
      await this.reloadBranches();
      return { ok: true };
    }, status === "closed" ? "closed" : "reopened");
  },
  async setStaffBranches(membershipId: string, branchIds: string[]): Promise<{ ok: true } | { ok: false; error: string }> {
    return branchCall(async () => {
      const { error } = await (supabase.rpc as any)("set_staff_branches", { p_membership_id: membershipId, p_branch_ids: branchIds });
      if (error) return { ok: false, error: error.message || "The staff member's branches were not saved" };
      return { ok: true };
    }, "saved");
  },

  // STEP 37f-3d: extra branches (database Step 37f-3b, server functions Step 37f-3c)
  // What one more open branch costs now (the Owner only); null = could not be loaded.
  async getExtraBranchQuote(): Promise<ExtraBranchQuote | null> {
    try {
      const { data, error } = await (supabase.rpc as any)("my_extra_branch_quote");
      if (error || !data || data.allowed !== true) return null;
      return {
        included: Number(data.included), open: Number(data.open), extraNow: Number(data.extra_now) || 0,
        nextIsExtra: data.next_is_extra === true, sellsExtra: data.sells_extra === true,
        priceMonthly: data.price_monthly == null ? null : Number(data.price_monthly),
        amountKobo: data.amount_kobo == null ? null : Number(data.amount_kobo),
        days: data.days == null ? null : Number(data.days), billingDate: data.billing_date ?? null,
      };
    } catch {
      return null;
    }
  },
  // Starts an extra branch's first payment (create-branch-payment): a saved card is
  // charged at once; otherwise the answer carries the Paystack popup's details.
  // expectedKobo = the amount the Owner was shown: never more is charged.
  async startBranchPayment(branchId: string, expectedKobo: number | null): Promise<BranchPaymentStart> {
    try {
      const { data, error } = await supabase.functions.invoke("create-branch-payment", {
        body: { branch_id: branchId, ...(expectedKobo ? { expected_kobo: expectedKobo } : {}) },
      });
      if (error) {
        let msg = error.message || "The payment could not be started";
        try { const b = await (error as any).context?.json?.(); if (b?.error) msg = b.error; } catch { /* keep the default */ }
        if (isNetworkErrorMessage(msg)) {
          void this.reloadBranches().catch(() => {});
          return { status: "error", error: "No answer from the server (slow or no connection), so it is not known whether your card was charged. Wait a moment and check the branch before trying again." };
        }
        return { status: "error", error: msg };
      }
      const d = (data ?? {}) as any;
      if (d.status === "activated") await this.reloadBranches();
      return {
        status: d.status ?? "error", error: d.error,
        amountKobo: d.amount_kobo == null ? undefined : Number(d.amount_kobo), days: d.days ?? undefined,
        billingDate: d.billing_date ?? null, checkout: d.checkout,
      };
    } catch (e: any) {
      return { status: "error", error: isNetworkErrorMessage(e?.message)
        ? "No answer from the server (slow or no connection), so it is not known whether your card was charged. Wait a moment and check the branch before trying again."
        : (e?.message || "The payment could not be started") };
    }
  },
  // After the Paystack popup: checked with Paystack, recorded, and the branch opened (confirm-branch-payment)
  async confirmBranchPayment(reference: string, branchId: string): Promise<{ ok: true } | { ok: false; error: string }> {
    try {
      const { data, error } = await supabase.functions.invoke("confirm-branch-payment", { body: { reference, branch_id: branchId } });
      if (error) {
        let msg = error.message || "The payment could not be confirmed";
        try { const b = await (error as any).context?.json?.(); if (b?.error) msg = b.error; } catch { /* keep the default */ }
        await this.reloadBranches().catch(() => false);
        return { ok: false, error: msg };
      }
      await this.reloadBranches();
      return (data as any)?.success ? { ok: true } : { ok: false, error: (data as any)?.error || "The payment could not be confirmed" };
    } catch (e: any) {
      await this.reloadBranches().catch(() => false);
      return { ok: false, error: e?.message || "The payment could not be confirmed" };
    }
  },
  // This month's bill, as the monthly renewal charges it (the Owner only); null = could not be loaded
  async getBillingSummary(): Promise<BillingSummary | null> {
    try {
      const { data, error } = await (supabase.rpc as any)("my_billing_summary");
      if (error || !data || data.allowed !== true) return null;
      const n = (v: any) => Number(v) || 0;
      return {
        planKobo: n(data.plan_kobo), extraSeats: n(data.extra_seats), seatKobo: n(data.seat_kobo),
        includedBranches: data.included_branches == null ? 1 : Number(data.included_branches), openBranches: n(data.open_branches),
        extraBranches: n(data.extra_branches), branchKobo: n(data.branch_kobo), totalKobo: n(data.total_kobo),
        problem: data.pricing_problem ?? null,
      };
    } catch {
      return null;
    }
  },

  async recordSale(sale: Omit<Sale, "id" | "createdAt" | "syncStatus">): Promise<
    | { ok: true; sale: Sale; offline: boolean }
    | { ok: false; error?: string }
  > {
    const ns: Sale = {
      ...sale, id: crypto.randomUUID(), createdAt: new Date().toISOString(), syncStatus: "pending",
      // STEP 29: label who recorded it (only used if it has to wait offline)
      ownerUid: db.user?.userId, ownerOrgId: db.user?.organizationId, ownerName: db.user?.username,
    };
    // STEP 14b-2: the database works out the real profit (Step 14a). Users
    // without margin access can't see cost, so their screen's figure would
    // be wrong — keep it empty instead.
    if (!canSeeMargins(db.user)) ns.profit = null;

    const prevSales = db.sales;
    const prevProducts = db.products;
    const prevBranchStock = db.branchStock; // STEP 37d-2

    db.sales = [ns, ...db.sales];
    db.products = db.products.map((p) => {
      const line = ns.items.find((it) => it.productId === p.id);
      return line ? { ...p, quantity: Math.max(0, p.quantity - line.qty) } : p;
    });
    // STEP 37d-2: the sale's branch's stock goes down too (the database does the same)
    if (ns.branchId && db.branchStock[ns.branchId]) {
      const rows = { ...db.branchStock[ns.branchId] };
      for (const it of ns.items) {
        const cur = rows[it.productId] ?? { quantity: 0, reorderLevel: null, reorderQuantity: null };
        rows[it.productId] = { ...cur, quantity: Math.max(0, cur.quantity - it.qty) };
      }
      db.branchStock = { ...db.branchStock, [ns.branchId]: rows };
    }
    persist();

    const result = await supabasePush.insertSale(ns);

    if (result.ok) {
      const idx = db.sales.findIndex((s) => s.id === ns.id);
      if (idx !== -1) db.sales[idx] = { ...db.sales[idx], syncStatus: "synced" };
      this.audit("Sale completed", `₦${ns.total.toFixed(2)}`, ns.payment);
      persist();
      return { ok: true, sale: (idx !== -1 ? db.sales[idx] : ns), offline: false };
    }

    if (result.isNetworkError) {
      this.audit("Sale completed (offline — pending sync)", `₦${ns.total.toFixed(2)}`, ns.payment);
      persist();
      return { ok: true, sale: ns, offline: true };
    }

    db.sales = prevSales;
    db.products = prevProducts;
    db.branchStock = prevBranchStock; // STEP 37d-2
    persist();
    console.error("[recordSale] failed:", result.error);
    toast.error("Sale could not be saved. Please try again, or contact your pharmacy owner if this continues.", { duration: 8000 });
    return { ok: false, error: result.error };
  },

  // STEP 29: returns the run already in progress if there is one, so the
  // logout button can WAIT for it instead of seeing "nothing to do".
  syncPendingSales(): Promise<void> {
    if (this._salesSync) return this._salesSync;
    const run = (async () => {
      if (!db.user?.organizationId) return;
      const ctx = await supabasePush._quickContext(); // STEP 29b: never hang (e.g. at logout)
      if (!ctx) return;
      // STEP 29: only this person's own unsent sales are ever uploaded.
      const pending = db.sales.filter(
        (s) => s.syncStatus === "pending" && ownedBy(s, ctx.uid, ctx.orgId, db.user?.username)
      );
      if (!pending.length) return;

      const ordered = [...pending].sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      );

      let syncedCount = 0;
      let changed = false;
      for (const s of ordered) {
        const result = await supabasePush.insertSale(s);
        const idx = db.sales.findIndex((x) => x.id === s.id);
        if (result.ok) {
          if (idx !== -1) db.sales[idx] = { ...db.sales[idx], syncStatus: "synced", syncError: undefined };
          syncedCount++;
          changed = true;
          continue;
        }
        if (result.isNetworkError) break; // still offline — try again later

        // STEP 29: the database refused this sale. Previously this stopped
        // EVERY later sale from syncing, forever. First check whether it is
        // already on the server (an earlier attempt can arrive even though
        // its reply was lost) — if so it is simply done.
        const exists = await supabasePush.saleExists(s.id);
        if (exists === true) {
          if (idx !== -1) db.sales[idx] = { ...db.sales[idx], syncStatus: "synced", syncError: undefined };
          syncedCount++;
          changed = true;
          continue;
        }
        if (exists === null) break; // could not check (connection) — try again later

        // Truly refused: keep it queued (never deleted), warn once, carry on.
        const msg = result.error || "refused by the database";
        if (idx !== -1 && db.sales[idx].syncError !== msg) {
          db.sales[idx] = { ...db.sales[idx], syncError: msg };
          changed = true;
          toast.error(
            `A sale recorded offline (₦${s.total.toFixed(2)}, ${new Date(s.createdAt).toLocaleString()}) could not be uploaded: ${msg}. It is kept on this device — please tell the Owner.`,
            { duration: 12000 }
          );
        }
      }
      if (changed) persist();
      if (syncedCount > 0) {
        toast.success(`${syncedCount} offline sale${syncedCount > 1 ? "s" : ""} synced to the cloud`);
      }
    })();
    this._salesSync = run.finally(() => {
      this._salesSync = null;
      // STEP 19b: register entries linked to these sales can go now.
      void this.syncPendingControlledDispenses();
    });
    return this._salesSync;
  },

  addSupplier(s: Omit<Supplier, "id">) {
    const ns = { ...s, id: crypto.randomUUID() };
    db.suppliers.push(ns);
    this.audit("Added supplier", ns.name);
    persist();
    void supabasePush.insertSupplier(ns);
    return ns;
  },
  updateSupplier(id: string, patch: Partial<Supplier>) {
    db.suppliers = db.suppliers.map((s) => s.id === id ? { ...s, ...patch } : s);
    persist();
    void supabasePush.updateSupplier(id, patch);
  },
  // STEP 12b: suppliers are no longer deleted directly from the browser
  // (Step 12a removed that permission). The database function
  // delete_or_archive_supplier() decides: ARCHIVE if any product refers to
  // the supplier (by id or by name), otherwise DELETE. It is Owner-only and
  // writes the audit-trail entry itself, so there is no client-side audit
  // here (that would record the action twice). The local list is changed
  // only AFTER the server confirms what it actually did.
  async deleteSupplier(id: string): Promise<
    | { ok: true; outcome: "deleted" | "archived" }
    | { ok: false; error: string }
  > {
    const result = await supabasePush.deleteOrArchiveSupplier(id);
    if (!result.ok) {
      return { ok: false, error: result.error || "Could not reach server" };
    }
    if (result.outcome === "archived") {
      db.suppliers = db.suppliers.map((x) => (x.id === id ? { ...x, active: false } : x));
    } else {
      db.suppliers = db.suppliers.filter((x) => x.id !== id);
    }
    persist();
    return { ok: true, outcome: result.outcome };
  },
  restoreSupplier(id: string) {
    const s = db.suppliers.find((x) => x.id === id);
    db.suppliers = db.suppliers.map((x) => (x.id === id ? { ...x, active: true } : x));
    if (s) this.audit("Restored supplier", s.name);
    persist();
    void supabasePush.updateSupplier(id, { active: true });
  },
  updateSettings(p: Partial<PharmacySettings>) {
    db.settings = { ...db.settings, ...p };
    // STEP 37d-4: the pharmacy's address, phone and PCN licence are the Main
    // branch's (the database copies them to it); the copy on this device too
    // STEP 37e-4b: and its Pharmacist-in-Charge is the Main branch's Superintendent Pharmacist
    if (("address" in p || "phone" in p || "premiseLicense" in p || "ownerName" in p) && db.branches.some((b) => b.isMain)) {
      db.branches = db.branches.map((b) => b.isMain ? { ...b,
        ...("address" in p ? { address: p.address || undefined } : {}),
        ...("phone" in p ? { phone: p.phone || undefined } : {}),
        ...("premiseLicense" in p ? { premiseLicense: p.premiseLicense || undefined } : {}),
        ...("ownerName" in p ? { pharmacistName: p.ownerName?.trim() || undefined } : {}) } : b);
    }
    persist();
    void supabasePush.updateOrgSettings(p);
  },
  audit(action: string, target: string, detail?: string) {
    const entry = { id: crypto.randomUUID(), user: db.user?.username ?? "system", action, target, detail, at: new Date().toISOString() };
    db.audit.unshift(entry);
    if (db.audit.length > 500) db.audit.length = 500;
    void supabasePush.insertAudit(entry);
  },
  login(username: string, password: string) {
    const cred = db.credentials.find((c) => c.username === username);
    const ok = cred && cred.passwordHash === hashPwd(password);
    const role: "Admin" | "Pharmacist" | null =
      username === "admin" ? "Admin" : username === "pharma" ? "Pharmacist" : null;
    const device = typeof navigator !== "undefined" ? navigator.userAgent.slice(0, 80) : "Unknown";
    db.loginActivity.unshift({
      id: crypto.randomUUID(), username, at: new Date().toISOString(),
      device, status: ok && role ? "success" : "failed",
    });
    if (db.loginActivity.length > 100) db.loginActivity.length = 100;
    if (!ok || !role) { persist(); return false; }
    db.user = { username, role };
    db.authReady = true;
    this.audit("Login", username);
    persist(); return true;
  },
  // STEP 29: unsent sales / register entries are KEPT on this device (parked,
  // labelled with who recorded them) and upload when that person signs in
  // here again; everything else is cleared as before. The "Logout" audit
  // entry is now written BEFORE signing out (recordLogoutAudit), because
  // after signing out the server no longer accepts it.
  logout() {
    this.stopRealtime();
    const parked = this._parkUnsent();
    // If the browser would not save the parked list, keep the unsent records
    // in the main store instead of deleting them.
    const keepSales = parked ? [] : db.sales.filter((s) => s.syncStatus === "pending");
    const keepCd = parked ? [] : db.controlledDispense.filter((c) => c.syncStatus === "pending");
    localStorage.removeItem(KEY);
    db = emptyDb();
    db.sales = keepSales;
    db.controlledDispense = keepCd;
    persist();
  },
  changePassword(username: string, oldPwd: string, newPwd: string): { ok: boolean; error?: string } {
    const cred = db.credentials.find((c) => c.username === username);
    if (!cred) return { ok: false, error: "User not found" };
    if (cred.passwordHash !== hashPwd(oldPwd)) return { ok: false, error: "Current password is incorrect" };
    cred.passwordHash = hashPwd(newPwd);
    this.audit("Password changed", username);
    persist();
    return { ok: true };
  },
  clearLoginActivity(keepCurrent = true) {
    const currentUser = db.user?.username;
    if (keepCurrent && currentUser) {
      const latest = db.loginActivity.find((l) => l.username === currentUser && l.status === "success");
      db.loginActivity = latest ? [latest] : [];
    } else {
      db.loginActivity = [];
    }
    this.audit("Cleared other sessions", currentUser ?? "system");
    persist();
  },
  async recordControlledDispense(d: Omit<ControlledDispense, "id" | "at" | "cashier" | "syncStatus" | "syncError" | "authorizedByName">): Promise<
    | { ok: true; entry: ControlledDispense; offline: boolean }
    | { ok: false; error?: string }
  > {
    const entry: ControlledDispense = {
      ...d, id: crypto.randomUUID(), at: new Date().toISOString(),
      cashier: db.user?.username ?? "system", syncStatus: "pending",
      // STEP 29: label who recorded it (only used if it has to wait offline)
      ownerUid: db.user?.userId, ownerOrgId: db.user?.organizationId, ownerName: db.user?.username,
    };

    // STEP 19b: a register entry is a RECORD of a sale. It no longer reduces
    // stock here (the sale already did — doing it again was the double
    // deduction fixed in Step 19a on the database side).
    const prevControlled = db.controlledDispense;

    db.controlledDispense = [entry, ...db.controlledDispense];
    persist();

    // STEP 19b: if the linked sale is itself still waiting to sync (offline),
    // the database can't see it yet — queue the entry; it is sent right after
    // its sale syncs.
    const linkedSale = d.saleId ? db.sales.find((s) => s.id === d.saleId) : undefined;
    if (linkedSale && linkedSale.syncStatus === "pending") {
      this.audit(
        "Controlled dispense (offline — pending sync)",
        d.productName,
        `${d.quantity} to ${d.patientName} (Rx ${d.prescriptionRef})`
      );
      persist();
      return { ok: true, entry, offline: true };
    }

    const result = await supabasePush.insertControlled(entry);

    if (result.ok) {
      const idx = db.controlledDispense.findIndex((c) => c.id === entry.id);
      if (idx !== -1) db.controlledDispense[idx] = { ...db.controlledDispense[idx], syncStatus: "synced" };
      this.audit("Controlled dispense", d.productName, `${d.quantity} to ${d.patientName} (Rx ${d.prescriptionRef})`);
      persist();
      return { ok: true, entry: (idx !== -1 ? db.controlledDispense[idx] : entry), offline: false };
    }

    if (result.isNetworkError) {
      this.audit(
        "Controlled dispense (offline — pending sync)",
        d.productName,
        `${d.quantity} to ${d.patientName} (Rx ${d.prescriptionRef})`
      );
      persist();
      return { ok: true, entry, offline: true };
    }

    db.controlledDispense = prevControlled;
    persist();
    console.error("[recordControlledDispense] failed:", result.error);
    toast.error(
      `Poisons Register entry could not be saved: ${result.error || "unknown error"}. Please try again or contact the Owner.`,
      { duration: 10000 }
    );
    return { ok: false, error: result.error };
  },

  // STEP 29: returns the run already in progress if there is one (see above).
  syncPendingControlledDispenses(): Promise<void> {
    if (this._controlledSync) return this._controlledSync;
    const run = (async () => {
      if (!db.user?.organizationId) return;
      const ctx = await supabasePush._quickContext(); // STEP 29b: never hang (e.g. at logout)
      if (!ctx) return;
      // STEP 29: only this person's own unsent entries are ever uploaded.
      const pending = db.controlledDispense.filter(
        (c) => c.syncStatus === "pending" && ownedBy(c, ctx.uid, ctx.orgId, db.user?.username)
      );
      if (!pending.length) return;

      const ordered = [...pending].sort(
        (a, b) => new Date(a.at).getTime() - new Date(b.at).getTime()
      );

      let syncedCount = 0;
      let changed = false;
      for (const c of ordered) {
        // STEP 19b: wait for the linked sale to reach the cloud first.
        if (c.saleId && db.sales.find((s) => s.id === c.saleId)?.syncStatus === "pending") continue;

        const result = await supabasePush.insertControlled(c);
        const idx = db.controlledDispense.findIndex((x) => x.id === c.id);
        if (result.ok) {
          if (idx !== -1) db.controlledDispense[idx] = { ...db.controlledDispense[idx], syncStatus: "synced", syncError: undefined };
          syncedCount++;
          changed = true;
        } else if (result.isNetworkError) {
          break; // still offline — try again later
        } else {
          // STEP 19b: the database refused this entry (not a network problem).
          // Previously this stopped ALL later entries from syncing, forever.
          // Now: keep it queued, mark it, warn once, and carry on with the rest.
          const msg = result.error || "refused by the database";
          if (idx !== -1 && db.controlledDispense[idx].syncError !== msg) {
            db.controlledDispense[idx] = { ...db.controlledDispense[idx], syncError: msg };
            changed = true;
            toast.error(
              `Poisons Register entry for ${c.productName} (Rx ${c.prescriptionRef}) could not be synced: ${msg}. Please tell the Owner.`,
              { duration: 12000 }
            );
          }
        }
      }
      if (changed) persist();
      if (syncedCount > 0) {
        toast.success(`${syncedCount} offline controlled-dispense record${syncedCount > 1 ? "s" : ""} synced to the cloud`);
      }
    })();
    this._controlledSync = run.finally(() => {
      this._controlledSync = null;
    });
    return this._controlledSync;
  },

  // ── STEP 29: logout that never loses unsent records ──────────────────────
  // How many of the signed-in person's sales / register entries have not
  // reached the server yet (only their own are in view — see _reconcileQueue).
  unsentCount(): { sales: number; dispenses: number } {
    return {
      sales: db.sales.filter((s) => s.syncStatus === "pending").length,
      dispenses: db.controlledDispense.filter((c) => c.syncStatus === "pending").length,
    };
  },

  // Tries to upload everything unsent (waiting for a run already in progress)
  // and returns what is STILL unsent afterwards.
  async syncAllPending(): Promise<{ sales: number; dispenses: number }> {
    try {
      // STEP 29b: one quick connection check first, so that with no
      // connection the logout button waits about 4 seconds, not twice that.
      if (await supabasePush._quickContext()) {
        await this.syncPendingSales();
        await this.syncPendingControlledDispenses();
      }
    } catch (e) {
      console.error("[unsent] sync before logout failed:", e);
    }
    return this.unsentCount();
  },

  // The "Logout" audit entry is written while still signed in. (It used to
  // be written AFTER signing out, so the server never received it.)
  async recordLogoutAudit(detail?: string): Promise<void> {
    if (!db.user) return;
    const entry: AuditEntry = {
      id: crypto.randomUUID(), user: db.user.username, action: "Logout",
      target: db.user.username, detail, at: new Date().toISOString(),
    };
    db.audit.unshift(entry);
    try {
      // STEP 29b: skip straight away if there is no connection
      if (!(await supabasePush._quickContext())) return;
      await withTimeout(supabasePush.insertAudit(entry), 5000);
    } catch {
      // offline: the logout cannot be recorded on the server
    }
  },

  // Moves the unsent records out of the main store into the parked list.
  // Returns false if the browser would not save them (they then stay put).
  parkUnsentNow(): boolean {
    return this._parkUnsent();
  },

  // Ends the sign-in on THIS device only (other devices stay signed in).
  // Supabase normally tells the server first; with no connection it refuses
  // and keeps the sign-in, so in that case the sign-in is removed from this
  // device directly (it cannot be used again from here).
  async signOutThisDevice(): Promise<{ offline: boolean }> {
    try {
      // STEP 29b: with an expired sign-in and no connection this can take
      // a long time — give up after 5 seconds and end it on this device.
      const { error } = await withTimeout(supabase.auth.signOut({ scope: "local" }), 5000);
      if (!error) return { offline: false };
      console.warn("[logout] server not reachable — ending the sign-in on this device only:", error.message);
    } catch (e) {
      console.warn("[logout] sign-out request failed — ending the sign-in on this device only:", e);
    }
    const auth = supabase.auth as unknown as { _removeSession?: () => Promise<void> };
    if (typeof auth._removeSession === "function") {
      await auth._removeSession(); // also tells the app "signed out"
    } else {
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith("sb-") && k.includes("-auth-token")) localStorage.removeItem(k);
      }
    }
    return { offline: true };
  },

  _parkUnsent(): boolean {
    const label = <T extends UnsentOwner & { cashier?: string }>(x: T): T =>
      x.ownerUid || x.ownerOrgId || x.ownerName
        ? x
        : { ...x, ownerUid: db.user?.userId, ownerOrgId: db.user?.organizationId, ownerName: db.user?.username ?? x.cashier };
    const sales = db.sales.filter((s) => s.syncStatus === "pending").map(label);
    const dispenses = db.controlledDispense.filter((c) => c.syncStatus === "pending").map(label);
    if (!sales.length && !dispenses.length) return true;
    const p = readParked();
    const ok = writeParked({ sales: mergeById(p.sales, sales), dispenses: mergeById(p.dispenses, dispenses) });
    if (!ok) return false;
    db.sales = db.sales.filter((s) => s.syncStatus !== "pending");
    db.controlledDispense = db.controlledDispense.filter((c) => c.syncStatus !== "pending");
    return true;
  },

  // At sign-in: this person's parked records come back into view (and
  // upload); anyone else's unsent records go (back) to the parked list and
  // are only counted in a notice.
  _reconcileQueue(uid: string, orgId: string, email: string) {
    const mine = (x: UnsentOwner & { cashier?: string }) => ownedBy(x, uid, orgId, email);
    const label = <T extends UnsentOwner & { cashier?: string }>(x: T): T =>
      !x.ownerUid && !x.ownerOrgId && !x.ownerName && mine(x)
        ? { ...x, ownerUid: uid, ownerOrgId: orgId, ownerName: email }
        : x;

    const foreignSales = db.sales.filter((s) => s.syncStatus === "pending" && !mine(s));
    const foreignCd = db.controlledDispense.filter((c) => c.syncStatus === "pending" && !mine(c));
    const p = readParked();
    const all: Parked = {
      sales: mergeById(p.sales, foreignSales),
      dispenses: mergeById(p.dispenses, foreignCd),
    };
    const rest: Parked = {
      sales: all.sales.filter((x) => !mine(x)),
      dispenses: all.dispenses.filter((x) => !mine(x)),
    };
    if (writeParked(rest)) {
      const back = { sales: all.sales.filter(mine), dispenses: all.dispenses.filter(mine) };
      const keepSales = db.sales.filter((s) => !(s.syncStatus === "pending" && !mine(s)));
      const keepCd = db.controlledDispense.filter((c) => !(c.syncStatus === "pending" && !mine(c)));
      db.sales = mergeById(back.sales, keepSales).map((s) => (s.syncStatus === "pending" ? label(s) : s));
      db.controlledDispense = mergeById(back.dispenses, keepCd).map((c) => (c.syncStatus === "pending" ? label(c) : c));
    } else {
      // Could not update the parked list: leave everything where it is.
      // Nothing is lost, and only this person's own records ever upload.
      db.sales = db.sales.map((s) => (s.syncStatus === "pending" ? label(s) : s));
      db.controlledDispense = db.controlledDispense.map((c) => (c.syncStatus === "pending" ? label(c) : c));
    }
    const left = readParked();
    db.heldForOthers = summarizeHeld({
      sales: left.sales.filter((x) => !mine(x)),
      dispenses: left.dispenses.filter((x) => !mine(x)),
    });
  },

  // STEP 37d-2: new products from a CSV file; their stock goes to one branch
  // (as for addProduct). Waits for the answer so Inventory can say what happened.
  // STEP 37d-5b: in one save, into that branch's list only (see addProduct)
  async importProducts(rows: Omit<Product, "id">[], branchId?: string | null): Promise<StockResult> {
    const newRows = rows.map((r) => ({ ...r, id: crypto.randomUUID() }));
    const main = db.branches.find((b) => b.isMain);
    const target = db.branchesLoaded ? (branchId && branchId !== ALL_BRANCHES ? branchId : main?.id) : undefined;
    const inOtherBranch = !!target && !!main && target !== main.id;
    db.products = [...db.products, ...newRows]; // STEP 37d-2: a new list, so the screens update
    if (target) {
      const t: Record<string, BranchStock> = {};
      for (const r of newRows) t[r.id] = { quantity: r.quantity, reorderLevel: r.reorderLevel ?? null, reorderQuantity: r.reorderQuantity ?? null,
        shelfAisle: r.shelfAisle || undefined, shelfShelf: r.shelfShelf || undefined, shelfBin: r.shelfBin || undefined, lastRestocked: r.lastRestocked || undefined };
      setBranchRows(target, t);
    }
    this.audit("CSV import", `${rows.length} products`);
    persist();
    const ok = await supabasePush.insertProducts(newRows, inOtherBranch ? target : null);
    return ok ? { ok: true } : { ok: false, error: "The new products could not be saved" };
  },

  setAuthUser(u: { id: string; email: string } | null) {
    if (!u) {
      // STEP 29: the sign-in has ended (logout, or it ended by itself). Unsent
      // records are parked, not deleted. If the browser would not save them,
      // they stay in the main store instead.
      const parked = this._parkUnsent();
      db.user = null;
      db.authReady = false;
      db.products = []; db.suppliers = []; db.audit = [];
      db.branches = []; db.myBranchIds = []; db.branchStock = {}; db.selectedBranch = ""; db.branchesLoaded = false; // STEP 37d-2
      db.sales = parked ? [] : db.sales.filter((s) => s.syncStatus === "pending");
      db.controlledDispense = parked ? [] : db.controlledDispense.filter((c) => c.syncStatus === "pending");
      db.extendedSalesLoaded = false;
      persist();
      this.stopRealtime();
      return;
    }

    // STEP 29: a DIFFERENT person is signing in on this device. Park the
    // previous person's unsent records and clear their pharmacy's data from view.
    if (db.user && db.user.username !== u.email) {
      const parked = this._parkUnsent();
      db.products = []; db.suppliers = []; db.audit = [];
      db.branches = []; db.myBranchIds = []; db.branchStock = {}; db.selectedBranch = ""; db.branchesLoaded = false; // STEP 37d-2
      db.sales = parked ? [] : db.sales.filter((s) => s.syncStatus === "pending");
      db.controlledDispense = parked ? [] : db.controlledDispense.filter((c) => c.syncStatus === "pending");
      db.settings = defaultSettings;
      db.plan = null; db.freePlan = null;
      db.extendedSalesLoaded = false;
      db.user = null;
    }

    if (db.user && db.user.username === u.email && db.user.memberRole) {
      db.user = { ...db.user, userId: u.id }; // STEP 29
      db.authReady = true;
      persist();
      return;
    }

    db.user = { username: u.email, role: undefined, userId: u.id }; // STEP 29: userId
    db.authReady = false;
    persist();
  },

  _realtimeChannel: null as ReturnType<typeof supabase.channel> | null,
  _pollInterval: null as ReturnType<typeof setInterval> | null,
  _hydrating: false,
  // STEP 29: the upload run in progress (null = none), so callers can wait for it
  _salesSync: null as Promise<void> | null,
  _controlledSync: null as Promise<void> | null,

  stopRealtime() {
    if (this._realtimeChannel) {
      supabase.removeChannel(this._realtimeChannel);
      this._realtimeChannel = null;
    }
    if (this._pollInterval) {
      clearInterval(this._pollInterval);
      this._pollInterval = null;
    }
  },

  async _syncFromServer(orgId: string) {
    void this.syncPendingSales();
    void this.syncPendingControlledDispenses();

    try {
      const cutoff = salesCutoffISO();
      const wantT = wantsTransfers(); // STEP 37e-2
      const [salesR, prodsR, orgR, marginsR, branchR, transfersR] = await Promise.all([
        supabase.from("sales").select(SALES_SELECT).eq("organization_id", orgId).gte("created_at", cutoff).order("created_at", { ascending: false }),
        supabase.from("products_safe_view").select("*").eq("organization_id", orgId).range(0, 4999),
        (supabase.from as any)("organizations")
          .select("subscription_tier, subscription_expires_at, billing_status, grace_period_started_at, cancel_at_period_end, is_api_client, name, address, phone, email, logo, premise_license, owner_name, owner_photo") // STEP 35e: cancel_at_period_end; STEP 36f: is_api_client
          .eq("id", orgId).maybeSingle(),
        fetchMargins(cutoff),
        fetchBranchData(orgId), // STEP 37d-2
        wantT ? fetchTransfers() : Promise.resolve(null), // STEP 37e-2
      ]);
      let changed = false;
      // STEP 37e-2: transfers (sent or received in another branch, on another device)
      if (transfersR) {
        if (JSON.stringify(transfersR) !== JSON.stringify(db.transfers) || !db.transfersLoaded || db.transfersFailed) {
          db.transfers = transfersR; db.transfersLoaded = true; db.transfersFailed = false; changed = true;
        }
      } else if (wantT && !db.transfersFailed) { db.transfersFailed = true; changed = true; } // STEP 37e-3
      // STEP 37d-2: branches, the ones this person may use, and branch stock
      if (branchR) {
        const before = JSON.stringify([db.branches, db.myBranchIds, db.branchStock, db.selectedBranch]);
        applyBranchData(branchR);
        if (JSON.stringify([db.branches, db.myBranchIds, db.branchStock, db.selectedBranch]) !== before) changed = true;
      }
      if (salesR.data) {
        const serverSales = applyMargins(salesR.data.map(rowToSale), marginsR);
        const serverIds = new Set(serverSales.map((s) => s.id));
        const pendingLocal = db.sales.filter((s) => s.syncStatus === "pending" && !serverIds.has(s.id));
        const merged = [...pendingLocal, ...serverSales].sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
        const fresh = JSON.stringify(merged.map((s) => s.id + s.createdAt + s.syncStatus));
        const current = JSON.stringify(db.sales.map((s) => s.id + s.createdAt + s.syncStatus));
        if (fresh !== current) { db.sales = merged; changed = true; }
      }
      if (prodsR.data) {
        const fresh = JSON.stringify(prodsR.data.map((p: any) => p.id + p.quantity));
        const current = JSON.stringify(db.products.map((p) => p.id + p.quantity));
        if (fresh !== current) { db.products = prodsR.data.map(rowToProduct); changed = true; }
      }
      if (orgR.data) {
        const freshName = orgR.data.name;
        if (freshName !== db.settings.name) {
          db.settings = { ...db.settings, ...rowToSettings(orgR.data) };
          changed = true;
        }
        if (db.user) {
          const newTier = orgR.data.subscription_tier ?? "free";
          const newExpiry = orgR.data.subscription_expires_at ?? null;
          const newBillingStatus = orgR.data.billing_status ?? "active";
          const newGraceStarted = orgR.data.grace_period_started_at ?? null;
          const newCancel = orgR.data.cancel_at_period_end === true; // STEP 35e
          const newApiClient = orgR.data.is_api_client === true || newTier === "api_only"; // STEP 36f
          if (
            db.user.subscriptionTier !== newTier ||
            db.user.subscriptionExpiresAt !== newExpiry ||
            db.user.billingStatus !== newBillingStatus ||
            db.user.gracePeriodStartedAt !== newGraceStarted ||
            (db.user.cancelAtPeriodEnd ?? false) !== newCancel ||
            (db.user.isApiClient ?? false) !== newApiClient
          ) {
            db.user = {
              ...db.user,
              subscriptionTier: newTier,
              subscriptionExpiresAt: newExpiry,
              billingStatus: newBillingStatus,
              gracePeriodStartedAt: newGraceStarted,
              cancelAtPeriodEnd: newCancel,
              isApiClient: newApiClient, // STEP 36f
            };
            changed = true;
          }
        }
      }
      if (changed) notify();
    } catch (e) {
      // silent — polling failure is non-critical
    }
  },

  startRealtime(orgId: string) {
    this.stopRealtime();

    const ch = supabase
      .channel(`org-sync-${orgId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "sales" },
        () => { void this._syncFromServer(orgId); }
      )
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "products" },
        () => { void this._syncFromServer(orgId); }
      )
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "products" },
        () => { void this._syncFromServer(orgId); }
      )
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "organizations" },
        () => { void this._syncFromServer(orgId); }
      )
      // STEP 37d-2: stock per branch (sales, stock changes and new products in any branch)
      .on("postgres_changes", { event: "*", schema: "public", table: "branch_stock" },
        () => { void this._syncFromServer(orgId); }
      )
      .subscribe();

    this._realtimeChannel = ch;
    this._pollInterval = setInterval(() => {
      void this._syncFromServer(orgId);
    }, 30_000);
  },

  // STEP 36j: register entries sent through the API (POST /poison_register)
  // are written straight into the database by PharmaGuard's server, not
  // through this app, so the Poisons Register and the Audit Trail showed them
  // (and the audit entries they make) only after the page was reloaded.
  // These two read the newest entries again and add any the app does not
  // have yet. The two pages call them when opened, every 30 seconds while
  // open and when the window comes back into view (useLiveRefresh, below).
  // Nothing is removed: entries saved on this device that have not been sent
  // yet stay, and register entries are never deleted. A full reload (sign-in)
  // still loads everything, as before.
  _registerRefresh: null as Promise<RefreshResult> | null,
  _auditRefresh: null as Promise<RefreshResult> | null,

  refreshRegister(): Promise<RefreshResult> {
    if (this._registerRefresh) return this._registerRefresh; // one at a time
    const run = (async (): Promise<RefreshResult> => {
      try {
        const orgId = db.user?.organizationId;
        if (!orgId) return { ok: false, error: { message: "Not signed in" } };
        // this device's own unsent entries finish uploading first
        if (this._controlledSync) await this._controlledSync.catch(() => undefined);
        // STEP 37e-3: controlled drugs moved between branches are lines of the
        // register too, so the transfers are read again at the same time
        const [{ data, error }, transfersOk] = await Promise.all([
          (supabase.from as any)("controlled_dispense")
            .select("*").eq("organization_id", orgId)
            .order("at", { ascending: false }).limit(LIVE_REFRESH_ROWS),
          wantsTransfers() ? this.reloadTransfers() : Promise.resolve(true),
        ]);
        if (error) return { ok: false, error: { message: error.message, code: error.code } };
        if (db.user?.organizationId !== orgId) return { ok: true }; // signed out meanwhile: change nothing
        const merged = mergeNewestById(db.controlledDispense, (data || []).map(rowToControlled), (c) => c.at, Number.POSITIVE_INFINITY);
        const sig = (list: ControlledDispense[]) => list.map((c) => `${c.id}|${c.syncStatus}|${c.syncError ?? ""}|${c.at}`).join(",");
        if (sig(merged) !== sig(db.controlledDispense)) {
          db.controlledDispense = merged;
          persist(); // saves it and tells every page
        }
        if (!transfersOk) return { ok: false, error: { message: "The transfers between branches could not be loaded" } }; // STEP 37e-3
        return { ok: true };
      } catch (e: any) {
        return { ok: false, error: { message: e?.message || "Network error" } };
      }
    })();
    this._registerRefresh = run;
    void run.then(() => { this._registerRefresh = null; });
    return run;
  },

  refreshAudit(): Promise<RefreshResult> {
    if (this._auditRefresh) return this._auditRefresh; // one at a time
    const run = (async (): Promise<RefreshResult> => {
      try {
        const orgId = db.user?.organizationId;
        if (!orgId) return { ok: false, error: { message: "Not signed in" } };
        const { data, error } = await (supabase.from as any)("audit_logs")
          .select("*").eq("organization_id", orgId)
          .order("at", { ascending: false }).limit(LIVE_REFRESH_ROWS);
        if (error) return { ok: false, error: { message: error.message, code: error.code } };
        if (db.user?.organizationId !== orgId) return { ok: true }; // signed out meanwhile: change nothing
        // the Audit Trail keeps the newest 500, as at sign-in
        const merged = mergeNewestById(db.audit, (data || []).map(rowToAudit), (a) => a.at, 500);
        const sig = (list: AuditEntry[]) => list.map((a) => `${a.id}|${a.at}`).join(",");
        if (sig(merged) !== sig(db.audit)) {
          db.audit = merged;
          persist(); // saves it and tells every page
        }
        return { ok: true };
      } catch (e: any) {
        return { ok: false, error: { message: e?.message || "Network error" } };
      }
    })();
    this._auditRefresh = run;
    void run.then(() => { this._auditRefresh = null; });
    return run;
  },

  async hydrateFromSupabase() {
    if (this._hydrating) return;
    this._hydrating = true;

    try {
      const { data: auth } = await supabase.auth.getUser();
      if (!auth.user) return;
      const uid = auth.user.id;
      const email = auth.user.email || "";

      // STEP 5 FIX (signup loop + unpaid seats):
      // BEFORE: when no active membership existed, this code updated the
      // invite row directly (skipping the seat-payment check), or inserted
      // an organization + Owner membership directly, then called itself
      // again with no limit. When the membership insert was rejected, it
      // looped forever, creating a new empty pharmacy on every pass
      // (428 pharmacies from one signup in testing).
      // NOW: account setup is done by two secure database functions:
      //   claim_my_invite()     — accepts a staff invite ONLY if the seat is paid
      //   create_my_pharmacy()  — creates pharmacy + Owner membership together,
      //                           in one transaction, at most once per user
      // and the membership lookup is retried AT MOST ONCE. If setup still
      // fails, the user sees a clear message instead of a silent loop.
      let membership: any = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        const { data: found, error: membershipError } = await (supabase.from as any)("memberships")
          .select("organization_id, role, can_view_margins, status")
          .eq("user_id", uid)
          .eq("status", "active")
          .maybeSingle();

        if (membershipError) {
          console.error("[hydrate] membership query failed:", membershipError.message);
          if (!db.authReady) {
            toast.error("Could not verify your pharmacy account — check your connection and reload.");
          }
          return;
        }

        if (found) {
          membership = found;
          break;
        }

        if (attempt > 0) {
          // Setup ran but there is still no active membership — stop here.
          // Never retry in a loop.
          console.error("[hydrate] account setup completed but no active membership was found");
          toast.error("Your pharmacy account could not be set up. Please reload the page, or contact PharmaGuard support if this continues.", { duration: 10000 });
          return;
        }

        // 1. Accept a PAID staff invite for this email, if there is one.
        const { data: claimedOrgId, error: claimError } = await (supabase.rpc as any)("claim_my_invite");
        if (claimError) {
          console.error("[hydrate] claim_my_invite failed:", claimError.message);
          toast.error(claimError.message || "Could not verify your invite — check your connection and reload.", { duration: 10000 });
          return;
        }
        if (claimedOrgId) {
          toast.success("Welcome! You've been connected to your pharmacy.");
          continue; // look the membership up again (once)
        }

        // 2. No invite: create this user's own pharmacy. The database
        //    refuses (with a clear message) if the user has an unpaid
        //    invite waiting or a suspended/removed membership.
        const { error: createError } = await (supabase.rpc as any)("create_my_pharmacy", { p_name: "My Pharmacy" });
        if (createError) {
          console.error("[hydrate] create_my_pharmacy failed:", createError.message);
          toast.error(createError.message || "Could not set up your pharmacy account — please reload.", { duration: 10000 });
          return;
        }
        // loop continues: look the membership up again (once)
      }

      if (!membership) return;

      const orgId: string = membership.organization_id;
      const memberRole: "Owner" | "Pharmacist" | "Cashier" = membership.role;
      const canViewMargins: boolean = membership.can_view_margins ?? false;
      const legacyRole: "Admin" | "Pharmacist" = memberRole === "Owner" ? "Admin" : "Pharmacist";

      db.user = {
        ...db.user,
        username: email,
        userId: uid, // STEP 29
        role: legacyRole,
        organizationId: orgId,
        memberRole,
        canViewMargins,
      };
      db.authReady = true;
      // STEP 29: bring back this person's parked unsent records (they upload
      // below); anyone else's stay parked and are shown in a notice.
      this._reconcileQueue(uid, orgId, email);
      persist();

      void this.syncPendingSales();
      void this.syncPendingControlledDispenses();

      const cutoff = salesCutoffISO();
      // STEP 37d-2: branches and stock per branch, read at the same time as the rest
      const branchP = fetchBranchData(orgId);
      const [prodsR, salesR, supR, contR, audR, profR, orgR, planR, marginsR] = await Promise.all([
        supabase.from("products_safe_view").select("*").eq("organization_id", orgId).range(0, 4999),
        supabase.from("sales").select(SALES_SELECT).eq("organization_id", orgId).gte("created_at", cutoff).order("created_at", { ascending: false }),
        supabase.from("suppliers").select("*").eq("organization_id", orgId).order("name"),
        (supabase.from as any)("controlled_dispense").select("*").eq("organization_id", orgId).order("at", { ascending: false }),
        (supabase.from as any)("audit_logs").select("*").eq("organization_id", orgId).order("at", { ascending: false }).limit(500),
        supabase.from("profiles").select("*").eq("id", uid).maybeSingle(),
        (supabase.from as any)("organizations").select("subscription_tier, subscription_expires_at, billing_status, grace_period_started_at, cancel_at_period_end, is_api_client, name, address, phone, email, logo, premise_license, owner_name, owner_photo").eq("id", orgId).maybeSingle(), // STEP 35e: cancel_at_period_end; STEP 36f: is_api_client
        (supabase.from as any)("plan_config").select("*"),
        fetchMargins(cutoff),
      ]);
      const branchR = await branchP; // STEP 37d-2

      if (prodsR.error) { console.error(prodsR.error); toast.error("Failed to load products"); }
      if (salesR.error) { console.error(salesR.error); toast.error("Failed to load sales"); }

      db.products = (prodsR.data || []).map(rowToProduct);

      const serverSales = applyMargins((salesR.data || []).map(rowToSale), marginsR);
      const serverIds = new Set(serverSales.map((s: Sale) => s.id));
      const pendingLocal = db.sales.filter((s) => s.syncStatus === "pending" && !serverIds.has(s.id));
      db.sales = [...pendingLocal, ...serverSales].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );

      db.suppliers = (supR.data || []).map(rowToSupplier);
      // STEP 19b: keep register entries recorded offline that have not synced
      // yet (previously they were replaced by the server list and lost).
      const serverControlled: ControlledDispense[] = ((contR as any).data || []).map(rowToControlled);
      const serverControlledIds = new Set(serverControlled.map((c) => c.id));
      const pendingControlled = db.controlledDispense.filter(
        (c) => c.syncStatus === "pending" && !serverControlledIds.has(c.id)
      );
      db.controlledDispense = [...pendingControlled, ...serverControlled].sort(
        (a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()
      );
      db.audit = ((audR as any).data || []).map(rowToAudit);
      if ((orgR as any)?.data) db.settings = { ...db.settings, ...rowToSettings((orgR as any).data) };

      const orgTier: string = (orgR as any)?.data?.subscription_tier ?? "free";
      const orgExpiry: string | null = (orgR as any)?.data?.subscription_expires_at ?? null;
      const orgBillingStatus: "active" | "grace_period" = (orgR as any)?.data?.billing_status ?? "active";
      const orgGraceStarted: string | null = (orgR as any)?.data?.grace_period_started_at ?? null;
      db.user = {
        ...db.user!,
        subscriptionTier: orgTier,
        subscriptionExpiresAt: orgExpiry,
        billingStatus: orgBillingStatus,
        gracePeriodStartedAt: orgGraceStarted,
        cancelAtPeriodEnd: (orgR as any)?.data?.cancel_at_period_end === true, // STEP 35e
        isApiClient: (orgR as any)?.data?.is_api_client === true || orgTier === "api_only", // STEP 36f
      };

      const plans: any[] = (planR as any)?.data || [];
      const thisPlan = plans.find((p: any) => p.tier === orgTier) || plans.find((p: any) => p.tier === "free");

      db.plan = thisPlan ? rowToPlan(thisPlan) : null;
      // STEP 19b: keep the Free plan too, for expired subscriptions.
      const freeRow = plans.find((p: any) => p.tier === "free");
      db.freePlan = freeRow ? rowToPlan(freeRow) : null;

      db.extendedSalesLoaded = false;
      // STEP 37d-2: if they could not be loaded, the screens show the product totals and
      // a sale goes to the person's branch on the server, as before branches.
      if (branchR) applyBranchData(branchR);
      else toast.error("Could not load your branches — stock is shown for the whole pharmacy and cannot be changed. Reload the page to try again.", { duration: 10000 });
      persist();
      if (wantsTransfers()) void this.reloadTransfers(); // STEP 37e-2

      this.startRealtime(orgId);
    } finally {
      this._hydrating = false;
    }
  },

  async loadExtendedSalesHistory(): Promise<{ ok: boolean; error?: string }> {
    const orgId = db.user?.organizationId;
    const maxDays = db.plan?.maxSalesHistoryDays ?? 0;
    if (!orgId) return { ok: false, error: "Not authenticated" };

    try {
      let query = supabase
        .from("sales")
        .select(SALES_SELECT)
        .eq("organization_id", orgId)
        .order("created_at", { ascending: false });

      let sinceISO: string | null = null;
      if (maxDays !== -1 && maxDays > 0) {
        sinceISO = new Date(Date.now() - maxDays * 86400000).toISOString();
        query = query.gte("created_at", sinceISO);
      }

      const [{ data, error }, margins] = await Promise.all([query, fetchMargins(sinceISO)]);
      if (error) return { ok: false, error: error.message };

      const existingIds = new Set(db.sales.map((s) => s.id));
      const newSales = applyMargins((data || []).map(rowToSale), margins).filter((s) => !existingIds.has(s.id));
      db.sales = [...db.sales, ...newSales].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      db.extendedSalesLoaded = true;
      persist();
      notify();
      return { ok: true };
    } catch (e: any) {
      return { ok: false, error: e.message ?? "Unknown error" };
    }
  },
};

function productToRow(p: Product, userId: string, orgId: string) {
  return {
    id: p.id, user_id: userId, organization_id: orgId,
    name: p.name, generic: p.generic, nafdac: p.nafdac, batch: p.batch,
    expiry: p.expiry || null, quantity: p.quantity, reorder_level: p.reorderLevel,
    reorder_quantity: p.reorderQuantity, pack_size: p.packSize, last_restocked: p.lastRestocked || null,
    cost_price: p.costPrice, selling_price: p.sellingPrice, supplier: p.supplier,
    supplier_id: p.supplierId || null, category: p.category, description: p.description || null,
    controlled: !!p.controlled, barcode: p.barcode || null,
    neml_drug_id: p.nemlDrugId || null, item_type: p.itemType || "pharmaceutical",
    shelf_aisle: p.shelfAisle || null, shelf_shelf: p.shelfShelf || null, shelf_bin: p.shelfBin || null,
    manufacturer: p.manufacturer?.trim() || null, country_of_source: p.countryOfSource?.trim() || null,
  };
}
// STEP 37d-5b: the branch a new product was added in (only sent for a branch
// other than the Main branch; empty = the Main branch, as before)
function withBranch<T extends object>(row: T, addedInBranch?: string | null): T & { added_in_branch?: string } {
  return addedInBranch ? { ...row, added_in_branch: addedInBranch } : row;
}
function rowToProduct(r: any): Product {
  return {
    id: r.id, name: r.name, generic: r.generic || "", nafdac: r.nafdac || "", batch: r.batch || "",
    expiry: r.expiry || "", quantity: r.quantity || 0, reorderLevel: r.reorder_level || 0,
    reorderQuantity: r.reorder_quantity || 0, packSize: r.pack_size || "",
    lastRestocked: r.last_restocked || undefined, costPrice: r.cost_price != null ? Number(r.cost_price) : null,
    sellingPrice: Number(r.selling_price) || 0, supplier: r.supplier || "",
    supplierId: r.supplier_id || undefined, category: r.category || "", description: r.description || "",
    controlled: !!r.controlled, barcode: r.barcode || undefined,
    nemlDrugId: r.neml_drug_id || undefined, itemType: r.item_type || "pharmaceutical",
    active: r.active !== false,
    shelfAisle: r.shelf_aisle || undefined, shelfShelf: r.shelf_shelf || undefined, shelfBin: r.shelf_bin || undefined,
    manufacturer: r.manufacturer || undefined, countryOfSource: r.country_of_source || undefined,
  };
}
function productPatchToRow(patch: Partial<Product>) {
  const out: any = {};
  const map: Record<string, string> = {
    name: "name", generic: "generic", nafdac: "nafdac", batch: "batch", expiry: "expiry",
    quantity: "quantity", reorderLevel: "reorder_level", reorderQuantity: "reorder_quantity",
    packSize: "pack_size", lastRestocked: "last_restocked", costPrice: "cost_price",
    sellingPrice: "selling_price", supplier: "supplier", supplierId: "supplier_id",
    category: "category", description: "description", controlled: "controlled",
    barcode: "barcode", nemlDrugId: "neml_drug_id", itemType: "item_type",
    active: "active",
    shelfAisle: "shelf_aisle", shelfShelf: "shelf_shelf", shelfBin: "shelf_bin",
    manufacturer: "manufacturer", countryOfSource: "country_of_source",
  };
  for (const [k, v] of Object.entries(patch)) {
    // STEP 14b-2: for staff without margin access the cost price is hidden
    // (null). Sending it back would ERASE the real cost price, and every
    // later sale of that product would be saved with cost 0. Skip it.
    if (k === "costPrice" && v == null) continue;
    if (k in map) out[map[k]] = (k === "expiry" || k === "lastRestocked") ? (v || null) : v;
  }
  return out;
}
function rowToSale(r: any): Sale {
  return {
    id: r.id, total: Number(r.total) || 0, profit: r.profit != null ? Number(r.profit) : null,
    payment: r.payment, cashier: r.cashier || "", customer: r.customer || undefined,
    createdAt: r.created_at,
    syncStatus: "synced",
    branchId: r.branch_id ?? null, // STEP 37d-2
    items: (r.sale_items || []).map((it: any) => ({
      id: it.id, productId: it.product_id, name: it.name, qty: it.qty,
      price: Number(it.price), cost: it.cost != null ? Number(it.cost) : undefined,
    })),
  };
}
function rowToSupplier(r: any): Supplier {
  return {
    id: r.id, name: r.name, contactPerson: r.contact_person || "", phone: r.phone || "",
    email: r.email || "", address: r.address || "", notes: r.notes || "",
    active: r.active !== false,
  };
}
function supplierToRow(s: Supplier, userId: string, orgId: string) {
  return {
    id: s.id, user_id: userId, organization_id: orgId, name: s.name,
    contact_person: s.contactPerson || null, phone: s.phone || null,
    email: s.email || null, address: s.address || null, notes: s.notes || null,
  };
}
function supplierPatchToRow(patch: Partial<Supplier>) {
  const out: any = {};
  const map: Record<string, string> = { name: "name", contactPerson: "contact_person", phone: "phone", email: "email", address: "address", notes: "notes" };
  for (const [k, v] of Object.entries(patch)) {
    // STEP 12b: `active` is a true/false flag. The `v || null` rule below
    // is for text fields only — it would turn `false` into null.
    if (k === "active") { if (typeof v === "boolean") out.active = v; continue; }
    if (k in map) out[map[k]] = v || null;
  }
  return out;
}
function rowToPlan(p: any): PlanConfig {
  return {
    tier: p.tier,
    displayName: p.display_name,
    priceMonthly: Number(p.price_monthly),
    maxProducts: p.max_products,
    maxStaff: p.max_staff,
    maxSalesHistoryDays: p.max_sales_history_days,
    canAiForecast: p.can_ai_forecast,
    canPoisonsRegister: p.can_poisons_register,
    canReports: p.can_reports,
    canSuppliers: p.can_suppliers,
    canAuditTrail: p.can_audit_trail,
    canApiAccess: p.can_api_access ?? false,
    canDisposalReport: p.can_disposal_report ?? false,
    maxBranches: typeof p.max_branches === "number" ? p.max_branches : 1, // STEP 37d-4
    // STEP 37f-3d: extra branches (Step 37f-3b); null or 0 = this plan sells none
    branchPriceMonthly: p.branch_price_monthly != null && Number(p.branch_price_monthly) > 0 ? Number(p.branch_price_monthly) : null,
  };
}
function rowToControlled(r: any): ControlledDispense {
  return {
    id: r.id, productId: r.product_id || "", productName: r.product_name, batch: r.batch || "",
    quantity: r.quantity || 0, amount: Number(r.amount) || 0, patientName: r.patient_name,
    patientPhone: r.patient_phone || "", prescriber: r.prescriber, prescriberRegNo: r.prescriber_reg_no || "",
    prescriptionRef: r.prescription_ref, cashier: r.cashier || "", at: r.at,
    syncStatus: "synced",
    saleId: r.sale_id ?? null,
    authorizedByName: r.authorized_by_name ?? null,
    externalSaleRef: r.external_sale_ref ?? null, // STEP 31d
    soldAt: r.sold_at ?? null,                    // STEP 31d
    branchId: r.branch_id ?? null,                // STEP 37d-2
  };
}
// STEP 36j: how many of the newest rows each live refresh reads (more than
// can arrive in 30 seconds; a full reload still loads everything)
const LIVE_REFRESH_ROWS = 200;
const LIVE_REFRESH_MS = 30_000;

// STEP 36j: the list the app has, plus the newest rows from the server: a row
// the app already has is replaced by the server's copy (e.g. now synced), new
// rows are added, nothing is removed. Newest first, at most `max` rows.
function mergeNewestById<T extends { id: string }>(current: T[], fromServer: T[], time: (x: T) => string, max: number): T[] {
  const byId = new Map<string, T>();
  for (const x of current) byId.set(x.id, x);
  for (const x of fromServer) byId.set(x.id, x);
  const ms = (x: T) => { const t = new Date(time(x)).getTime(); return Number.isNaN(t) ? 0 : t; };
  const list = Array.from(byId.values()).sort((a, b) => ms(b) - ms(a));
  return Number.isFinite(max) ? list.slice(0, max) : list;
}

function rowToAudit(r: any): AuditEntry {
  return { id: r.id, user: r.username || "", action: r.action, target: r.target || "", detail: r.detail || undefined, at: r.at,
    branchId: r.branch_id ?? null }; // STEP 37d-3b
}
function rowToSettings(r: any): Partial<PharmacySettings> {
  return {
    name: r.name || undefined, address: r.address || undefined, phone: r.phone || undefined,
    email: r.email || undefined, premiseLicense: r.premise_license || undefined,
    logo: r.logo || undefined, ownerPhoto: r.owner_photo || undefined, ownerName: r.owner_name || undefined,
    vatEnabled: r.vat_enabled ?? undefined,
    vatRate: r.vat_rate != null ? Number(r.vat_rate) : undefined,
  };
}
function settingsPatchToRow(p: Partial<PharmacySettings>) {
  const out: any = {};
  if (p.name !== undefined) out.name = p.name;
  if (p.address !== undefined) out.address = p.address;
  if (p.phone !== undefined) out.phone = p.phone;
  if (p.email !== undefined) out.email = p.email;
  if (p.premiseLicense !== undefined) out.premise_license = p.premiseLicense;
  if (p.logo !== undefined) out.logo = p.logo;
  if (p.ownerPhoto !== undefined) out.owner_photo = p.ownerPhoto;
  if (p.ownerName !== undefined) out.owner_name = p.ownerName;
  if (p.vatEnabled !== undefined) out.vat_enabled = p.vatEnabled;
  if (p.vatRate !== undefined) out.vat_rate = p.vatRate;
  return out;
}

const supabasePush = {
  async _context(): Promise<{ uid: string; orgId: string } | null> {
    try {
      const { data } = await supabase.auth.getSession();
      const uid = data.session?.user?.id;
      const orgId = db.user?.organizationId;
      if (!uid || !orgId) return null;
      return { uid, orgId };
    } catch {
      return null;
    }
  },
  // STEP 29b: the sale / Poisons Register path must never wait for the
  // sign-in to be renewed. With no connection and an expired sign-in token,
  // Supabase keeps retrying the renewal (about 25 seconds per attempt) before
  // it answers — that left the till stuck on "Saving sale…". If the device
  // says it is offline, or there is no answer within 4 seconds, treat it as
  // offline: the sale is already saved on this device and uploads later.
  async _quickContext(): Promise<{ uid: string; orgId: string } | null> {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return null;
    try {
      return await withTimeout(this._context(), CONTEXT_TIMEOUT_MS);
    } catch {
      return null;
    }
  },
  // STEP 37d-2: true = saved
  // STEP 37d-5b: addedInBranch = the branch (not the Main branch) the product
  // was added in: the database starts it in that branch's list, with its stock.
  // The database's reason is shown when it refuses (e.g. not your branch).
  async insertProduct(p: Product, addedInBranch?: string | null): Promise<boolean> {
    const ctx = await this._context(); if (!ctx) return false;
    const { error } = await supabase.from("products").insert(withBranch(productToRow(p, ctx.uid, ctx.orgId), addedInBranch) as any);
    if (error) { console.error(error); toast.error(`Could not sync product to cloud${error.message ? `: ${error.message}` : ""}`); return false; }
    return true;
  },
  async insertProducts(rows: Product[], addedInBranch?: string | null): Promise<boolean> {
    const ctx = await this._context(); if (!ctx) return false;
    if (!rows.length) return true;
    const { error } = await supabase.from("products").insert(rows.map((r) => withBranch(productToRow(r, ctx.uid, ctx.orgId), addedInBranch)) as any);
    if (error) { console.error(error); toast.error(`Could not sync imported products${error.message ? `: ${error.message}` : ""}`); return false; }
    return true;
  },
  async updateProduct(id: string, patch: Partial<Product>) {
    const ctx = await this._context(); if (!ctx) return;
    const row = productPatchToRow(patch);
    if (!Object.keys(row).length) return;
    const { error } = await supabase.from("products").update(row).eq("id", id).eq("organization_id", ctx.orgId);
    if (error) { console.error(error); toast.error("Could not sync product update"); }
  },
  async deleteOrArchiveProduct(id: string): Promise<
    { ok: true; outcome: "deleted" | "archived" } | { ok: false; error?: string }
  > {
    const ctx = await this._context();
    if (!ctx) return { ok: false, error: "offline" };
    try {
      const { data, error } = await withTimeout(
        supabase.rpc("delete_or_archive_product", { p_product_id: id }),
        SALE_WRITE_TIMEOUT_MS,
      );
      if (error) {
        console.error(error);
        return { ok: false, error: error.message };
      }
      const outcome: "deleted" | "archived" = data === "archived" ? "archived" : "deleted";
      return { ok: true, outcome };
    } catch (e: any) {
      return { ok: false, error: e?.message || "Network error" };
    }
  },
  async insertSale(s: Sale): Promise<{ ok: boolean; error?: string; isNetworkError?: boolean }> {
    const ctx = await this._quickContext(); // STEP 29b
    if (!ctx) {
      return { ok: false, error: "offline", isNetworkError: true };
    }

    try {
      const { error } = await withTimeout(
        (supabase.rpc as any)("record_sale_atomic", { // STEP 37d-2: + p_branch_id
          p_sale_id: s.id,
          p_organization_id: ctx.orgId,
          p_user_id: ctx.uid,
          p_cashier: s.cashier,
          p_customer: s.customer || null,
          p_payment: s.payment,
          p_total: s.total,
          p_profit: s.profit,
          p_items: s.items.map((it) => ({
            product_id: it.productId || null,
            name: it.name,
            qty: it.qty,
            price: it.price,
            cost: it.cost ?? 0,
          })),
          // STEP 37d-2: the branch the sale came out of (empty = the server
          // uses the Main branch, or the person's only branch)
          p_branch_id: s.branchId ?? null,
        }),
        SALE_WRITE_TIMEOUT_MS,
      ) as { error: any };

      if (error) {
        console.error(error);
        return { ok: false, error: error.message, isNetworkError: isNetworkErrorMessage(error.message) };
      }

      return { ok: true };
    } catch (e: any) {
      return { ok: false, error: e?.message || "Network error", isNetworkError: true };
    }
  },
  // STEP 29: true = the sale is on the server, false = it is not,
  // null = could not check (connection problem).
  async saleExists(id: string): Promise<boolean | null> {
    try {
      const { data, error } = await withTimeout(
        supabase.from("sales").select("id").eq("id", id).maybeSingle(),
        SALE_WRITE_TIMEOUT_MS,
      );
      if (error) return null;
      return !!data;
    } catch {
      return null;
    }
  },
  async insertSupplier(s: Supplier) {
    const ctx = await this._context(); if (!ctx) return;
    const { error } = await supabase.from("suppliers").insert(supplierToRow(s, ctx.uid, ctx.orgId));
    if (error) { console.error(error); toast.error("Could not sync supplier"); }
  },
  async updateSupplier(id: string, patch: Partial<Supplier>) {
    const ctx = await this._context(); if (!ctx) return;
    const row = supplierPatchToRow(patch);
    if (!Object.keys(row).length) return;
    const { error } = await supabase.from("suppliers").update(row).eq("id", id).eq("organization_id", ctx.orgId);
    if (error) { console.error(error); toast.error("Could not sync supplier update"); }
  },
  async deleteOrArchiveSupplier(id: string): Promise<
    { ok: true; outcome: "deleted" | "archived" } | { ok: false; error?: string }
  > {
    const ctx = await this._context();
    if (!ctx) return { ok: false, error: "offline" };
    try {
      // `as any`: this database function is newer than the generated types file
      const { data, error } = await withTimeout(
        (supabase.rpc as any)("delete_or_archive_supplier", { p_supplier_id: id }),
        SALE_WRITE_TIMEOUT_MS,
      ) as { data: unknown; error: { message: string } | null };
      if (error) {
        console.error(error);
        return { ok: false, error: error.message };
      }
      if (data !== "archived" && data !== "deleted") {
        return { ok: false, error: "Unexpected reply from server" };
      }
      return { ok: true, outcome: data };
    } catch (e: any) {
      return { ok: false, error: e?.message || "Network error" };
    }
  },
  async insertControlled(d: ControlledDispense): Promise<{ ok: boolean; error?: string; isNetworkError?: boolean }> {
    const ctx = await this._quickContext(); // STEP 29b
    if (!ctx) {
      return { ok: false, error: "offline", isNetworkError: true };
    }

    try {
      const { error } = await withTimeout(
        (supabase.rpc as any)("record_dispense_atomic", { // STEP 37d-2: + p_branch_id
          p_dispense_id: d.id,
          p_organization_id: ctx.orgId,
          p_user_id: ctx.uid,
          p_product_id: d.productId || null,
          p_product_name: d.productName,
          p_batch: d.batch,
          p_quantity: d.quantity,
          p_amount: d.amount,
          p_patient_name: d.patientName,
          p_patient_phone: d.patientPhone || null,
          p_prescriber: d.prescriber,
          p_prescriber_reg_no: d.prescriberRegNo || null,
          p_prescription_ref: d.prescriptionRef,
          p_cashier: d.cashier,
          // STEP 19b: link to the sale (null = not linked; the database flags it)
          p_sale_id: d.saleId ?? null,
          // STEP 20b: pharmacist authorization (needed for Cashier entries)
          p_authorization_id: d.authorizationId ?? null,
          // STEP 37d-2: the branch (an entry linked to a sale goes in its sale's branch anyway)
          p_branch_id: d.branchId ?? null,
        }),
        SALE_WRITE_TIMEOUT_MS,
      ) as { error: any };
      if (error) {
        console.error(error);
        return { ok: false, error: error.message, isNetworkError: isNetworkErrorMessage(error.message) };
      }
      return { ok: true };
    } catch (e: any) {
      return { ok: false, error: e?.message || "Network error", isNetworkError: true };
    }
  },
  async insertAudit(a: AuditEntry) {
    const ctx = await this._context(); if (!ctx) return;
    const { error } = await (supabase.from as any)("audit_logs").insert({
      id: a.id, user_id: ctx.uid, organization_id: ctx.orgId,
      username: a.user, action: a.action,
      target: a.target, detail: a.detail || null, at: a.at,
    });
    if (error) console.error(error);
  },
  async updateOrgSettings(p: Partial<PharmacySettings>) {
    const ctx = await this._context(); if (!ctx) return;
    const row = settingsPatchToRow(p);
    if (!Object.keys(row).length) return;
    const { error } = await (supabase.from as any)("organizations").update(row).eq("id", ctx.orgId);
    if (error) { console.error(error); toast.error("Could not save pharmacy settings"); }
  },
};

if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    db.isOffline = false;
    notify();
    void store.syncPendingSales();
    void store.syncPendingControlledDispenses();
  });
  window.addEventListener("offline", () => {
    db.isOffline = true;
    notify();
  });
}

export function useStore<T>(selector: (db: DB) => T): T {
  return useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => selector(store.get()),
    () => selector(store.get()),
  );
}

// STEP 36j: plain words for why something could not be loaded (the Team tab
// only said "Failed to load team"; in the live test the reason was a sign-in
// that had expired while the page stayed open).
export function explainLoadError(err: { message?: string; code?: string } | null | undefined): { text: string; signInExpired: boolean } {
  const msg = String(err?.message ?? "");
  const code = String(err?.code ?? "");
  if (code === "PGRST301" || code === "PGRST303" || /jwt|token.*expired|session.*(expired|missing)|invalid claim|not signed in/i.test(msg)) {
    return { text: "Your sign-in has expired. Refresh the page to sign in again.", signInExpired: true };
  }
  if (/failed to fetch|networkerror|network request failed|load failed|network error/i.test(msg)) {
    return { text: "No internet connection. Check your connection and try again.", signInExpired: false };
  }
  if (code === "57014" || /statement timeout|canceling statement/i.test(msg)) {
    return { text: "PharmaGuard took too long to answer. Please try again in a moment.", signInExpired: false };
  }
  return { text: msg ? `Reason: ${msg}` : "Please try again.", signInExpired: false };
}

// STEP 36j: keeps a page's list up to date while it is open: reads the newest
// entries when the page opens, every 30 seconds while the window is in view,
// and when the window comes back into view. refreshNow() is the page's
// Refresh button (it says why, if it fails).
export function useLiveRefresh(kind: "register" | "audit", enabled: boolean) {
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const mounted = useRef(true);

  const run = useCallback(async (byHand: boolean) => {
    if (!enabled) return;
    if (byHand) setRefreshing(true);
    const r = kind === "register" ? await store.refreshRegister() : await store.refreshAudit();
    if (!mounted.current) return;
    if (byHand) setRefreshing(false);
    if (r.ok) {
      setLastUpdated(new Date());
    } else if (byHand) {
      const why = explainLoadError(r.error);
      toast.error(`Could not refresh. ${why.text}`, {
        duration: 10000,
        ...(why.signInExpired ? { action: { label: "Refresh page", onClick: () => window.location.reload() } } : {}),
      });
    }
  }, [kind, enabled]);

  useEffect(() => {
    mounted.current = true;
    if (!enabled) return () => { mounted.current = false; };
    void run(false);
    const inView = () => typeof document === "undefined" || document.visibilityState === "visible";
    const timer = setInterval(() => { if (inView()) void run(false); }, LIVE_REFRESH_MS);
    const onBack = () => { if (inView()) void run(false); };
    document.addEventListener("visibilitychange", onBack);
    window.addEventListener("focus", onBack);
    return () => {
      mounted.current = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onBack);
      window.removeEventListener("focus", onBack);
    };
  }, [run, enabled]);

  return { lastUpdated, refreshing, refreshNow: () => run(true) };
}

export function salesVelocityMap(sales: Sale[], days = 30): Map<string, number> {
  const since = Date.now() - days * 86400000;
  const m = new Map<string, number>();
  for (const s of sales) {
    if (new Date(s.createdAt).getTime() < since) continue;
    for (const it of s.items) m.set(it.productId, (m.get(it.productId) || 0) + it.qty);
  }
  return m;
}

export function movementSpeed(unitsLast30: number): "Fast" | "Medium" | "Slow" {
  if (unitsLast30 >= 30) return "Fast";
  if (unitsLast30 >= 5) return "Medium";
  return "Slow";
}

// STEP 35c: the grace period after a failed renewal. The Plan & Billing tab
// promises the paid plan until the pharmacy is moved to Free, and the
// server keeps the paid plan until the daily renewal job (renew-subscriptions)
// downgrades it after GRACE_PERIOD_DAYS. Before, the app treated any past
// "paid until" date as Free at once, so during the grace period paid
// features were locked, the banner said "Free" and "Retry payment" asked for
// the Free plan (refused). One extra day is allowed because that job runs
// once a day; after that the app falls back to Free even if the job did not run.
export const GRACE_PERIOD_DAYS = 3;
const GRACE_ALLOWANCE_DAYS = GRACE_PERIOD_DAYS + 1;

// STEP 37d-2: the branch the screens show, and what this person may choose.
//   mine       the open branches this person may use (the Owner: every open branch)
//   isAll      the Owner is looking at all branches together (totals)
//   current    the one branch shown (null when isAll, or not loaded yet)
//   multi      the pharmacy has more than one open branch (the picker is shown)
//   noBranch   a Pharmacist or Cashier with no open branch (cannot sell or change stock)
export function useBranch() {
  const branches = useStore((s) => s.branches);
  const myIds = useStore((s) => s.myBranchIds);
  const selected = useStore((s) => s.selectedBranch);
  const loaded = useStore((s) => s.branchesLoaded);
  const role = useStore((s) => s.user?.memberRole);
  return useMemo(() => {
    const mine = usableBranches(branches, myIds);
    const canPickAll = role === "Owner" && mine.length > 1;
    const isAll = canPickAll && selected === ALL_BRANCHES;
    const current = isAll ? null : (mine.find((b) => b.id === selected) ?? null);
    const multi = branches.filter((b) => b.status === "open").length > 1;
    return { loaded, branches, mine, selected, isAll, current, canPickAll, multi,
      noBranch: loaded && role !== "Owner" && mine.length === 0 };
  }, [branches, myIds, selected, loaded, role]);
}
// STEP 37d-2: the products with the chosen branch's stock (see branchView)
// STEP 37d-5b: with more than one open branch, only the products the chosen
// branch carries; all = also the shared list's other products (carried: false)
export function useBranchProducts(opts?: { all?: boolean }): Product[] {
  const products = useStore((s) => s.products);
  const stock = useStore((s) => s.branchStock);
  const selected = useStore((s) => s.selectedBranch);
  const loaded = useStore((s) => s.branchesLoaded);
  const several = useStore((s) => severalOpen(s.branches));
  const all = !!opts?.all;
  return useMemo(() => branchView(products, stock, loaded ? selected : "", { listOnly: several, withAll: all }),
    [products, stock, selected, loaded, several, all]);
}

// STEP 37d-3b: the records of the branch chosen at the top of the screen.
// Sales, Poisons Register entries and audit entries with no branch (made
// before branches) belong to the Main branch. "All branches" (the Owner), a
// pharmacy with one open branch, or branches not loaded: every record, as
// before (with one open branch the Owner still sees a closed branch's records).
// The database itself gives Pharmacists and Cashiers only the records of the
// branches they work in (Step 37d-3a); this only narrows what is shown.
//   all         every record is shown
//   current     the one branch shown (null when all)
//   multi       the pharmacy has more than one open branch
//   showBranch  lists show which branch each record is from (every record shown
//               and the pharmacy has, or had, more than one branch)
//   label       "All branches" or the branch's name ("" with one branch)
//   premises    the name, address, phone and PCN premises licence to print:
//               the branch's own when one branch of several is shown
//               STEP 37e-4b: + its Superintendent Pharmacist and PCN registration
//               number (the Main branch's name: the pharmacy's Pharmacist-in-Charge)
export type BranchPremises = { name: string; branchName: string; address: string; phone: string; premiseLicense: string;
  pharmacistName: string; pharmacistRegNo: string };
export function useBranchScope() {
  const b = useBranch();
  const settings = useStore((s) => s.settings);
  return useMemo(() => {
    const mainId = b.branches.find((x) => x.isMain)?.id ?? null;
    const names = new Map(b.branches.map((x) => [x.id, x.name]));
    const multi = b.loaded && b.multi;
    const current = multi && !b.isAll ? b.current : null;
    const all = !current;
    const branchOf = (id?: string | null) => id || mainId;
    const inScope = (id?: string | null) => all || branchOf(id) === current!.id;
    const branchName = (id?: string | null) => names.get(branchOf(id) ?? "") ?? "";
    const main = b.branches.find((x) => x.isMain); // STEP 37e-4b
    const premises: BranchPremises = multi && current
      ? { name: settings.name, branchName: current.name,
          // the Main branch's details are the pharmacy's; another branch has its own (never the Main licence)
          address: current.address || (current.isMain ? settings.address : "") || "",
          phone: current.phone || (current.isMain ? settings.phone : "") || "",
          premiseLicense: current.premiseLicense || (current.isMain ? settings.premiseLicense : "") || "",
          // STEP 37e-4b: never another branch's pharmacist
          pharmacistName: (current.isMain ? settings.ownerName?.trim() || current.pharmacistName : current.pharmacistName) || "",
          pharmacistRegNo: current.pharmacistRegNo || "" }
      : { name: settings.name, branchName: multi ? "All branches" : "", address: settings.address || "",
          phone: settings.phone || "", premiseLicense: settings.premiseLicense || "",
          // STEP 37e-4b: one branch: the Main branch's (= the pharmacy's) pharmacist; all branches: none
          pharmacistName: multi ? "" : (settings.ownerName?.trim() || main?.pharmacistName || ""),
          pharmacistRegNo: multi ? "" : (main?.pharmacistRegNo || "") };
    return { all, current, multi, showBranch: all && b.loaded && b.branches.length > 1, label: multi ? (current ? current.name : "All branches") : "",
      inScope, branchName, premises };
  }, [b, settings]);
}
export function useBranchSales(): Sale[] {
  const sales = useStore((s) => s.sales);
  const { inScope } = useBranchScope();
  return useMemo(() => sales.filter((x) => inScope(x.branchId)), [sales, inScope]);
}
export function useBranchDispenses(): ControlledDispense[] {
  const list = useStore((s) => s.controlledDispense);
  const { inScope } = useBranchScope();
  return useMemo(() => list.filter((x) => inScope(x.branchId)), [list, inScope]);
}
export function useBranchAudit(): AuditEntry[] {
  const list = useStore((s) => s.audit);
  const { inScope } = useBranchScope();
  return useMemo(() => list.filter((x) => inScope(x.branchId)), [list, inScope]);
}

export function usePlan() {
  const plan = useStore((s) => s.plan);
  const freePlan = useStore((s) => s.freePlan);
  const user = useStore((s) => s.user);
  const products = useStore((s) => s.products);

  const pastPaidDate = user?.subscriptionExpiresAt
    ? new Date(user.subscriptionExpiresAt) < new Date()
    : false;
  // STEP 35c: inside the grace period the paid plan still counts
  const graceStart = user?.gracePeriodStartedAt ? new Date(user.gracePeriodStartedAt).getTime() : NaN;
  const inGraceWindow =
    user?.billingStatus === "grace_period" &&
    Number.isFinite(graceStart) &&
    Date.now() < graceStart + GRACE_ALLOWANCE_DAYS * 86400000;
  const isExpired = pastPaidDate && !inGraceWindow;

  // STEP 19b: an expired subscription falls back to the real Free plan
  // (previously null, which also locked Free features such as the Poisons
  // Register and used a hard-coded 50-product limit).
  const effectivePlan = isExpired ? freePlan : plan;

  return {
    plan: effectivePlan,
    tier: isExpired ? "free" : (user?.subscriptionTier ?? "free"),
    isExpired,
    canAiForecast:       effectivePlan?.canAiForecast       ?? false,
    canPoisonsRegister:  effectivePlan?.canPoisonsRegister  ?? false,
    canReports:          effectivePlan?.canReports          ?? false,
    canSuppliers:        effectivePlan?.canSuppliers        ?? false,
    canAuditTrail:       effectivePlan?.canAuditTrail       ?? false,
    canApiAccess:        effectivePlan?.canApiAccess        ?? false,
    canDisposalReport:   effectivePlan?.canDisposalReport   ?? false,
    atProductLimit: effectivePlan
      ? (effectivePlan.maxProducts !== -1 && products.length >= effectivePlan.maxProducts)
      : products.length >= 50,
    productLimit: effectivePlan?.maxProducts ?? 50,
    staffLimit:   effectivePlan?.maxStaff   ?? 1,
    branchLimit:  effectivePlan?.maxBranches ?? 1, // STEP 37d-4: open branches allowed (-1 = no limit)
    branchPrice:  effectivePlan?.branchPriceMonthly ?? null, // STEP 37f-3d: price of each extra open branch a month (null = none sold)
    billingStatus: user?.billingStatus ?? "active",
    gracePeriodStartedAt: user?.gracePeriodStartedAt ?? null,
    cancelAtPeriodEnd: user?.cancelAtPeriodEnd ?? false, // STEP 35e
    isApiClient: user?.isApiClient ?? false, // STEP 36f
  };
}

// STEP 37e-2: the stock transfers the chosen branch takes part in (every one
// with "All branches"), and who may do what, by the database's rules: the
// Owner in every branch; a Pharmacist only in branches they work in; never a
// Cashier. waiting = on the way to a branch this person can receive into.
export function useTransfers() {
  const transfers = useStore((s) => s.transfers);
  const loaded = useStore((s) => s.transfersLoaded);
  const role = useStore((s) => s.user?.memberRole);
  const myIds = useStore((s) => s.myBranchIds);
  const b = useBranch();
  return useMemo(() => {
    const cur = b.isAll ? null : b.current;
    const list = cur ? transfers.filter((t) => t.fromBranchId === cur.id || t.toBranchId === cur.id) : transfers;
    const works = (id: string) => role === "Owner" || (role === "Pharmacist" && myIds.includes(id));
    const isOpen = (id: string) => b.branches.find((x) => x.id === id)?.status === "open";
    const canSendFrom = (id: string) => works(id) && isOpen(id);
    const canReceive = (t: StockTransfer) => t.status === "in_transit" && works(t.toBranchId) && isOpen(t.toBranchId);
    const canCancel = (t: StockTransfer) => t.status === "in_transit" && works(t.fromBranchId);
    const name = (id: string) => b.branches.find((x) => x.id === id)?.name ?? "Unknown branch";
    const waiting = list.filter((t) => canReceive(t) && (!cur || t.toBranchId === cur.id));
    return { list, loaded, waiting, canSendFrom, canReceive, canCancel, name };
  }, [transfers, loaded, role, myIds, b]);
}

// STEP 37e-3: controlled drugs moved between branches, as lines of each
// branch's Poisons Register. Only a transfer's controlled lines count.
//   out  in the sending branch's register from the moment it is sent (the
//        stock has left); a cancelled transfer stays, marked as returned
//   in   in the receiving branch's register once received, with the quantity
//        that arrived (a shortage is shown on both lines)
export type RegisterTransferLine = {
  key: string;
  transferId: string;
  number: number;
  branchId: string;             // whose register the line is in
  direction: "out" | "in";
  otherBranchId: string;        // sent to / received from
  at: string;                   // when sent (out) or received (in)
  productId: string;
  productName: string;
  batch?: string;
  expiry?: string;
  qty: number;                  // sent (out) or arrived (in)
  qtySent: number;
  qtyReceived: number | null;
  status: TransferStatus;
  sentByName?: string;
  receivedByName?: string;
  receivedAt?: string;
  receiveNote?: string;
  cancelledByName?: string;
  cancelledAt?: string;
  cancelReason?: string;
};
export function registerTransferLines(list: StockTransfer[]): RegisterTransferLine[] {
  const lines: RegisterTransferLine[] = [];
  for (const t of list) {
    for (const i of t.items) {
      if (!i.controlled) continue;
      const base = {
        transferId: t.id, number: t.number, productId: i.productId, productName: i.productName, batch: i.batch, expiry: i.expiry,
        qtySent: i.qtySent, qtyReceived: i.qtyReceived, status: t.status, sentByName: t.sentByName, receivedByName: t.receivedByName,
        receivedAt: t.receivedAt, receiveNote: t.receiveNote, cancelledByName: t.cancelledByName, cancelledAt: t.cancelledAt, cancelReason: t.cancelReason,
      };
      lines.push({ ...base, key: `${t.id}:${i.productId}:out`, branchId: t.fromBranchId, direction: "out", otherBranchId: t.toBranchId, at: t.sentAt, qty: i.qtySent });
      if (t.status === "received" && t.receivedAt) {
        lines.push({ ...base, key: `${t.id}:${i.productId}:in`, branchId: t.toBranchId, direction: "in", otherBranchId: t.fromBranchId, at: t.receivedAt, qty: i.qtyReceived ?? 0 });
      }
    }
  }
  // newest first, like the dispensing log
  return lines.sort((a, b) => (b.at || "").localeCompare(a.at || "") || b.number - a.number || a.productName.localeCompare(b.productName) || a.direction.localeCompare(b.direction));
}
// wanted: the register shows transfers (the Owner and Pharmacists of a pharmacy
// with more than one branch; never an API client, which cannot transfer);
// loaded: false until they have been read (the Inspection PDF waits for it);
// failed: the last attempt to read them failed;
// onTheWay: controlled transfers sent to the branch shown, not received yet
export function useRegisterTransfers() {
  const transfers = useStore((s) => s.transfers);
  const loaded = useStore((s) => s.transfersLoaded);
  const failed = useStore((s) => s.transfersFailed);
  const role = useStore((s) => s.user?.memberRole);
  const isApiClient = useStore((s) => s.user?.isApiClient === true);
  const branchCount = useStore((s) => s.branches.length);
  const scope = useBranchScope();
  return useMemo(() => {
    const wanted = (role === "Owner" || role === "Pharmacist") && branchCount > 1 && !isApiClient;
    const lines = wanted ? registerTransferLines(transfers).filter((l) => scope.inScope(l.branchId)) : [];
    const onTheWay = wanted
      ? transfers.filter((t) => t.status === "in_transit" && t.items.some((i) => i.controlled) && scope.inScope(t.toBranchId)).length
      : 0;
    return { wanted, loaded, failed, lines, onTheWay };
  }, [transfers, loaded, failed, role, isApiClient, branchCount, scope]);
}
