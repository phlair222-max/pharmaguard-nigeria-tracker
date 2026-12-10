import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Plus, Pencil, Trash2, PackagePlus, Search, Upload, Download, AlertTriangle, ArrowUp, ArrowDown, ArrowUpDown, ShieldAlert, ScanLine, Camera, Pill, ShoppingBasket, GraduationCap, MapPin, Archive, ChevronLeft, ChevronRight, Lock, Building2, ListPlus, ListMinus } from "lucide-react"; // STEP 37d-2: + Building2; STEP 37d-5b: + ListPlus, ListMinus
import { store, useStore, Product, salesVelocityMap, movementSpeed, useBranch, useBranchProducts, useBranchSales, BRANCHES_NOT_LOADED, type StockChange } from "@/lib/store"; // STEP 37d-2: + branches; STEP 37d-3b: + useBranchSales
import { NGN, expiryTier, daysUntil, movementBadgeClass, formatShelfLocation } from "@/lib/format"; // STEP 36f: expiryBadgeClass no longer used here
import { toast } from "sonner";
import { format } from "date-fns";
import { cn } from "@/lib/utils";
import { BarcodeScanner } from "@/components/BarcodeScanner";
import { ExpiryScanner } from "@/components/ExpiryScanner";
import { parseScan, sameBarcode, sameBatch } from "@/lib/gs1"; // STEP 37d-2c
import { supabase } from "@/integrations/supabase/client";
import { resolveEffectiveRole, canEditProducts } from "@/lib/permissions"; // STEP 34d

const DEFAULT_CATEGORIES = ["Analgesics","Antibiotics","Antimalarials","Antihypertensives","Antiretrovirals","Antidiabetics","Cardiovascular","Vitamins","Supplements","Contraceptives","Controlled Substances"];
const DEFAULT_PACK_SIZES = ["10 Tablets","20 Tablets","30 Capsules","Bottle","Sachet","Box","Vial","Tube","5ml","10ml","100ml","Pack of 6","Pack of 10"];
const CAT_KEY = "pg_custom_categories";
const PACK_KEY = "pg_custom_pack_sizes";
const loadCustom = (k: string): string[] => { try { return JSON.parse(localStorage.getItem(k) || "[]"); } catch { return []; } };
const saveCustom = (k: string, v: string[]) => localStorage.setItem(k, JSON.stringify(v));

// EXPIRY ALERTS (Nov 2026): formatShelfLocation() now lives in
// src/lib/format.ts so the Dashboard and disposal report use the same one.

type NemlDrug = {
  id: string;
  name: string;
  forms_and_strengths: string | null;
  category: string | null;
  is_controlled: boolean;
  requires_trained_personnel: boolean;
  notes: string | null;
  source_list: string | null; // STEP 25d: "neml_8" (NEML 8th Edition) or "ppmv" (PPMV list)
};

// STEP 25d: which official list a catalogue entry comes from. The same medicine
// can be on both lists (e.g. Paracetamol); the tag tells them apart, and a PPMV
// entry also means a Patent Medicine Vendor may stock it.
function nemlSourceLabel(src: string | null): string {
  if (src === "neml_8") return "NEML 8th ed.";
  if (src === "ppmv") return "PPMV list";
  return src || "Catalogue";
}

const empty: Omit<Product, "id"> = {
  name: "", generic: "", nafdac: "", batch: "", expiry: "", quantity: 0,
  reorderLevel: 10, reorderQuantity: 30, packSize: "10 Tablets",
  costPrice: 0, sellingPrice: 0, supplier: "", category: "Analgesics", description: "",
  controlled: false, itemType: "pharmaceutical", nemlDrugId: undefined,
  shelfAisle: "", shelfShelf: "", shelfBin: "",
  manufacturer: "", countryOfSource: "",
};

// STEP 31g: a product can reach the app without an expiry date (products added
// through the API before Step 31e, or a CSV import without that column). The
// table showed it with format(new Date("")), which throws "Invalid time value"
// and took the whole page down ("Something went wrong") as soon as such a
// product was on screen; its status also showed as "Safe". Such products now
// show "No expiry" and can be found with the "Missing expiry date" filter.
const hasExpiry = (p: { expiry?: string | null }) => !!p.expiry && Number.isFinite(new Date(p.expiry).getTime());

// STEP 23a: expiry filters opened from the Dashboard alerts (and the dropdown).
// "near" = expiring within 90 days (kept for older links).
const EXPIRY_FILTERS = new Set(["expired", "exp30", "exp60", "exp90", "near"]);

// STEP 24: NEML search helpers (word-by-word matching).
// Splits the typed text into lower-case words and keeps only safe characters.
function nemlSearchWords(term: string): string[] {
  return term
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}./+-]/gu, ""))
    .filter((w) => w.length > 0)
    .slice(0, 6);
}

// Best matches first: (0) name has every word and starts with the first word,
// (1) name has every word, (2) name starts with the first word, (3) the rest
// (matched partly via forms/strengths). A–Z within each group.
function rankNemlResults<T extends { name: string }>(rows: T[], words: string[]): T[] {
  const score = (r: T) => {
    const n = r.name.toLowerCase();
    const all = words.every((w) => n.includes(w));
    const starts = words.length > 0 && n.startsWith(words[0]);
    return all && starts ? 0 : all ? 1 : starts ? 2 : 3;
  };
  // STEP 25d: the same name from two lists sits side by side, NEML first.
  const srcRank = (r: T) => ((r as { source_list?: string | null }).source_list === "neml_8" ? 0 : 1);
  return [...rows].sort((a, b) => score(a) - score(b) || a.name.localeCompare(b.name) || srcRank(a) - srcRank(b));
}

// STEP 37d-2b: CSV import helpers. The headings the template uses (also the
// Export CSV headings), the other ways people write them, and how values are read.
const CSV_HEADERS = ["name","generic","nafdac","batch","expiry","quantity","reorderLevel","reorderQuantity","packSize","lastRestocked","costPrice","sellingPrice","supplier","category","barcode","controlled","shelfAisle","shelfShelf","shelfBin","manufacturer","countryOfSource"] as const;
const csvKey = (h: string) => h.replace(/^\uFEFF/, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const CSV_ALIASES: Record<string, string> = (() => {
  const m: Record<string, string> = {};
  for (const h of CSV_HEADERS) m[csvKey(h)] = h;
  const more: Record<string, string[]> = {
    name: ["productname", "brandname", "product", "drug", "drugname", "item", "itemname"],
    generic: ["genericname"],
    nafdac: ["nafdacno", "nafdacnumber", "nafdacregno", "nafdacregistrationno", "nafdacregistrationnumber", "nafdacreg"],
    batch: ["batchno", "batchnumber", "lot", "lotno", "lotnumber", "batchlot", "batchlotno"],
    expiry: ["expirydate", "exp", "expdate", "expires", "expiration", "expirationdate"],
    quantity: ["qty", "quantityreceived", "stock", "quantityinstock"],
    reorderQuantity: ["reorderqty"],
    packSize: ["pack"],
    costPrice: ["cost", "costprice"],
    sellingPrice: ["price", "sellprice", "retailprice", "sellingpricengn", "pricengn"],
    shelfAisle: ["aisle"],
    shelfShelf: ["shelf"],
    shelfBin: ["bin"],
    countryOfSource: ["country", "countryoforigin"],
  };
  for (const [f, list] of Object.entries(more)) for (const a of list) m[a] = f;
  return m;
})();
const CSV_NUMBERS = new Set(["quantity", "reorderLevel", "reorderQuantity", "costPrice", "sellingPrice"]);
const CSV_LABEL: Record<string, string> = {
  quantity: "quantity", reorderLevel: "reorder level", reorderQuantity: "reorder quantity", costPrice: "cost price",
  sellingPrice: "selling price", expiry: "expiry", lastRestocked: "last restocked",
};
// a number written with or without ₦, NGN, commas or spaces; null = not a number
function csvNumber(v: string): number | null {
  const t = v.replace(/^ngn/i, "").replace(/[₦,\s]/g, "");
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}
// a date as YYYY-MM-DD, or null when it is not a real date. Accepts 2028-06-30,
// 2028/06/30, and day first as written in Nigeria: 30/06/2028, 30-06-2028,
// 30.06.2028, 30/06/28. A month only (06/2028 or 2028-06, as on many packs)
// means the last day of that month.
function csvDate(v: string): string | null {
  const t = v.trim();
  const ok = (y: number, mo: number, d: number) => {
    if (y < 100) y += 2000;
    if (mo < 1 || mo > 12 || d < 1 || y < 1990 || y > 2100) return null;
    const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    if (d > last) return null;
    return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  };
  const lastDay = (y: number, mo: number) => (mo >= 1 && mo <= 12 ? ok(y, mo, new Date(Date.UTC(y < 100 ? y + 2000 : y, mo, 0)).getUTCDate()) : null);
  let m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) return ok(+m[1], +m[2], +m[3]);
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/);
  if (m) return ok(+m[3], +m[2], +m[1]);
  m = t.match(/^(\d{1,2})[-/.](\d{4})$/);
  if (m) return lastDay(+m[2], +m[1]);
  m = t.match(/^(\d{4})[-/.](\d{1,2})$/);
  if (m) return lastDay(+m[1], +m[2]);
  return null;
}
type ImportPlan = {
  fileName: string; branchId?: string; branchName?: string;
  toCreate: Omit<Product, "id">[]; restock: { productId: string; qty: number }[];
  restockedQty: number; newBatchCount: number; mergedRows: number; noCategory: number; expired: number;
  problems: string[]; sample: Omit<Product, "id">[];
};

// STEP 37d-2: the figures kept per branch (stock, reorder level and quantity,
// shelf location, last restocked) and a comparison that treats empty values alike
const BRANCH_KEYS = new Set<string>(["quantity", "reorderLevel", "reorderQuantity", "shelfAisle", "shelfShelf", "shelfBin", "lastRestocked"]);
const blank = (v: unknown) => v === undefined || v === null || v === "";
const sameValue = (a: unknown, b: unknown) => (blank(a) && blank(b)) || a === b;
// STEP 37d-5b: a product as the edit form needs it: the product's own (shared)
// selling price, not the branch's, and none of the screen-only fields, so
// saving never turns a branch price into everyone's price
function forEdit(p: Product): Product {
  const { carried: _c, sharedPrice, stockSellValue: _v, ...rest } = p;
  return { ...rest, sellingPrice: sharedPrice ?? p.sellingPrice };
}
// STEP 37d-5b: "Healthy stock" = above its reorder level, and its expiry date
// more than 90 days away (a product with no expiry date on file is not counted)
const HEALTHY_DAYS = 90;

export default function Inventory() {
  // STEP 37d-2: the stock, reorder level, shelf and last-restocked date shown are
  // those of the branch chosen at the top (with "All branches": the totals, and
  // stock cannot be changed until a branch is chosen). The product list itself is
  // shared by every branch.
  const products = useBranchProducts();
  const branch = useBranch();
  const stockLocked = branch.isAll;
  const stockBranch = branch.current;
  // STEP 37d-5b: with several open branches, each branch shows only the products
  // it carries (a new branch starts empty). "All products" adds the rest of
  // the pharmacy's list, marked "Not in list", to add from. The shared list
  // (allProducts) is also what duplicates, scans and CSV rows are matched against,
  // so a drug already in the pharmacy's list is never added a second time.
  const allProducts = useBranchProducts({ all: true });
  const listMode = branch.multi && !stockLocked && !!stockBranch;
  const [showAll, setShowAll] = useState(false);
  const shown = listMode && showAll ? allProducts : products;
  const [listBusy, setListBusy] = useState(false);
  const [bulk, setBulk] = useState<{ kind: "add" | "remove"; ids: string[] } | null>(null);
  // STEP 37d-3b: Fast / Medium / Slow from the sales of the branch shown (as its stock)
  const sales = useBranchSales();
  const suppliers = useStore((s) => s.suppliers);
  // STEP 34d: only the Owner and Pharmacists may add, change, receive, delete or
  // restore products. The database refuses everyone else (rules products_insert
  // and products_update, and delete_or_archive_product since Step 34c), so a
  // Cashier sees the inventory read-only instead of buttons that fail. The rule
  // itself lives in permissions.ts (canEditProducts).
  const user = useStore((s) => s.user);
  // STEP 36f: in an API client nobody edits products here: they are managed
  // through the API (the database refuses it too since Step 36b)
  const isApiClient = user?.isApiClient === true;
  const canEdit = canEditProducts(resolveEffectiveRole(user), isApiClient);
  // STEP 37d-5b: a branch's own prices: the Owner, in a branch other than the
  // Main branch (which always sells at the product's own price)
  const canPrice = canEdit && user?.memberRole === "Owner" && listMode && !!stockBranch && !stockBranch.isMain;
  const [branchPriceText, setBranchPriceText] = useState("");
  const [branchPriceWas, setBranchPriceWas] = useState<number | null>(null);
  const [params, setParams] = useSearchParams();
  const filter = params.get("filter") || "all";
  // STEP 23a: filters that follow the Dashboard expiry rule (see the list below).
  const isExpiryFilter = EXPIRY_FILTERS.has(filter);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("all");
  const [supFilter, setSupFilter] = useState("all");
  const [expFilter, setExpFilter] = useState("all");
  const [moveFilter, setMoveFilter] = useState("all");
  const [editing, setEditing] = useState<Product | null>(null);
  const [draft, setDraft] = useState<Omit<Product, "id">>(empty);
  const [open, setOpen] = useState(false);
  const [receiveFor, setReceiveFor] = useState<Product | null>(null);
  // STEP 37d-2b: the entry a "new batch" was started from (null = a normal Add / Edit)
  const [newBatchOf, setNewBatchOf] = useState<Product | null>(null);
  const [receiveQty, setReceiveQty] = useState(0);
  const [receiving, setReceiving] = useState(false); // STEP 37d-2
  const [saving, setSaving] = useState(false);       // STEP 37d-2
  const [importing, setImporting] = useState(false); // STEP 37d-2
  const [importPlan, setImportPlan] = useState<ImportPlan | null>(null); // STEP 37d-2b: the preview
  // STEP 37d-2c: "Scan to receive" (a USB / Bluetooth scanner types into the box; or the phone camera)
  const [scanReceiveOpen, setScanReceiveOpen] = useState(false);
  const [scanReceiveCamera, setScanReceiveCamera] = useState(false);
  const [scanText, setScanText] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<Product | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [dupWarn, setDupWarn] = useState<Product[] | null>(null);
  const [customCats, setCustomCats] = useState<string[]>(() => loadCustom(CAT_KEY));
  const [customPacks, setCustomPacks] = useState<string[]>(() => loadCustom(PACK_KEY));
  const [newCat, setNewCat] = useState("");
  const [newPack, setNewPack] = useState("");

  const [barcodeScanOpen, setBarcodeScanOpen] = useState(false);
  const [barcodeSearchOpen, setBarcodeSearchOpen] = useState(false);
  const [expiryScanOpen, setExpiryScanOpen] = useState(false);

  const [nemlResults, setNemlResults] = useState<NemlDrug[]>([]);
  const [nemlOpen, setNemlOpen] = useState(false);
  const [selectedNeml, setSelectedNeml] = useState<NemlDrug | null>(null);
  const nemlDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // STEP 24: NEML search matches WORD BY WORD. Before, the whole text had to
  // appear as one piece of the name, so "amoxicillin clav" or
  // "paracetamol 500" found nothing. Now every word typed must appear in the
  // drug name OR its forms/strengths, in any order. Words are cleaned to
  // letters, digits and . / + - (so % _ , ( ) can't change the query).
  // Results are ranked: names containing every word first, then A–Z.
  // A request counter makes sure a slow older reply never replaces a newer one.
  const nemlRequestRef = useRef(0);
  const searchNeml = useCallback((term: string) => {
    if (nemlDebounceRef.current) clearTimeout(nemlDebounceRef.current);
    const words = nemlSearchWords(term);
    if (words.length === 0 || words.join("").length < 2) {
      nemlRequestRef.current++;
      setNemlResults([]); setNemlOpen(false);
      return;
    }
    nemlDebounceRef.current = setTimeout(async () => {
      const requestId = ++nemlRequestRef.current;
      let query = (supabase.from as any)("neml_drugs")
        .select("id, name, forms_and_strengths, category, is_controlled, requires_trained_personnel, notes, source_list"); // STEP 25d
      // One explicit filter: (word 1 in name or forms) AND (word 2 in name or forms) AND …
      const perWord = words.map((w) => `or(name.ilike.%${w}%,forms_and_strengths.ilike.%${w}%)`);
      query = query.or(`and(${perWord.join(",")})`);
      const { data, error } = await query.order("name").limit(40);
      if (requestId !== nemlRequestRef.current) return; // a newer search is running
      if (error) { console.error(error); return; }
      const ranked = rankNemlResults((data || []) as NemlDrug[], words).slice(0, 8);
      setNemlResults(ranked);
      setNemlOpen(ranked.length > 0);
    }, 300);
  }, []);

  const onProductNameChange = (v: string) => {
    if (selectedNeml && v !== selectedNeml.name) {
      setSelectedNeml(null);
      setDraft((d) => ({ ...d, name: v, nemlDrugId: undefined }));
    } else {
      setDraft((d) => ({ ...d, name: v }));
    }
    if (draft.itemType !== "non_pharmaceutical") searchNeml(v);
  };

  const selectNemlDrug = (drug: NemlDrug) => {
    setSelectedNeml(drug);
    setDraft((d) => ({
      ...d,
      name: drug.name,
      nemlDrugId: drug.id,
      category: drug.category || d.category,
    }));
    setNewCat(""); // STEP 25d: leave "custom category" mode, show the copied category
    setNemlOpen(false);
    setNemlResults([]);
  };

  const setItemType = (v: "pharmaceutical" | "non_pharmaceutical") => {
    setDraft((d) => ({ ...d, itemType: v, ...(v === "non_pharmaceutical" ? { nemlDrugId: undefined } : {}) }));
    if (v === "non_pharmaceutical") { setSelectedNeml(null); setNemlOpen(false); setNemlResults([]); }
  };

  type SortKey = "name" | "generic" | "nafdac" | "packSize" | "batch" | "expiry" | "quantity" | "reorderLevel" | "reorderQuantity" | "costPrice" | "sellingPrice" | "supplier";
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const toggleSort = (k: SortKey) => {
    if (sortKey === k) setSortDir((d) => d === "asc" ? "desc" : "asc");
    else { setSortKey(k); setSortDir("asc"); }
  };
  // STEP 25d: the category list also includes every category your products
  // actually use (e.g. ones copied from the NEML/PPMV catalogue, or older ones
  // like "Psychiatric"). Before, such products could not be found with the
  // category filter, and the form showed them as "Others".
  const CATEGORIES = useMemo(() => {
    const used = Array.from(new Set(allProducts.map((p) => (p.category || "").trim()).filter(Boolean))); // STEP 37d-5b: the whole list
    const known = new Set([...DEFAULT_CATEGORIES, ...customCats, "Others"]);
    const extra = used.filter((c) => !known.has(c)).sort((a, b) => a.localeCompare(b));
    return [...DEFAULT_CATEGORIES, ...customCats, ...extra, "Others"];
  }, [customCats, allProducts]);
  // STEP 25d: "custom mode" = the person chose "Others" and is typing a new
  // category. Tracked on its own, so a category that is simply not in the
  // list (e.g. just copied from a NEML medicine) is shown as itself.
  const customCatMode = draft.category === "" || newCat !== "";
  const formCategories = useMemo(
    () => (!customCatMode && draft.category && !CATEGORIES.includes(draft.category)
      ? [...CATEGORIES.slice(0, -1), draft.category, "Others"]
      : CATEGORIES),
    [CATEGORIES, customCatMode, draft.category]
  );
  const PACK_SIZES = useMemo(() => [...DEFAULT_PACK_SIZES, ...customPacks, "Others"], [customPacks]);

  const velocity = useMemo(() => salesVelocityMap(sales, 30), [sales]);

  const list = useMemo(() => {
    const filtered = shown.filter((p) => { // STEP 37d-5b: shown = the branch's list, or all products
      const isActive = p.active !== false;
      // STEP 23a: the expiry filters use the SAME rule as the Dashboard alerts:
      // only stock with quantity > 0, and active AND archived products
      // (archived rows are labelled). So the number on the Dashboard matches
      // the number of rows here. The Archive button does not apply to them.
      if (isExpiryFilter) {
        if (!(p.quantity > 0) || !Number.isFinite(daysUntil(p.expiry))) return false;
        const d = daysUntil(p.expiry);
        if (filter === "expired" && !(d < 0)) return false;
        if (filter === "exp30" && !(d >= 0 && d <= 30)) return false;
        if (filter === "exp60" && !(d > 30 && d <= 60)) return false;
        if (filter === "exp90" && !(d > 60 && d <= 90)) return false;
        if (filter === "near" && !(d >= 0 && d <= 90)) return false;
      } else if (showArchived) { if (isActive) return false; }
      else { if (!isActive) return false; }
      const t = hasExpiry(p) ? expiryTier(p.expiry) : "none"; // STEP 31g: no expiry is not "Safe"
      const sold30 = velocity.get(p.id) || 0;
      const speed = movementSpeed(sold30);
      if (filter === "low" && p.quantity > p.reorderLevel) return false;
      // STEP 37d-5b: stock filters are about products this branch carries
      if ((filter === "low" || filter === "out" || filter === "healthy") && p.carried === false) return false;
      if (filter === "out" && p.quantity > 0) return false;
      if (filter === "healthy" && !(p.quantity > p.reorderLevel && hasExpiry(p) && daysUntil(p.expiry) > HEALTHY_DAYS)) return false;
      if (filter === "controlled" && !p.controlled) return false;
      // STEP 18: helps pharmacies fill in manufacturers on older products.
      if (filter === "nomanufacturer" && (p.manufacturer || "").trim()) return false;
      if (filter === "noexpiry" && hasExpiry(p)) return false; // STEP 31g
      if (cat !== "all" && p.category !== cat) return false;
      if (supFilter !== "all" && p.supplierId !== supFilter && p.supplier !== supFilter) return false;
      if (expFilter !== "all" && t !== expFilter) return false;
      if (moveFilter !== "all" && (speed !== moveFilter || p.carried === false)) return false; // STEP 37d-5b: + not in this branch
      const term = q.trim().toLowerCase();
      if (!term) return true;
      return p.name.toLowerCase().includes(term)
        || p.generic.toLowerCase().includes(term)
        || p.nafdac.toLowerCase().includes(term)
        || p.batch.toLowerCase().includes(term)
        || (p.shelfAisle || "").toLowerCase().includes(term)
        || (p.shelfShelf || "").toLowerCase().includes(term)
        || (p.shelfBin || "").toLowerCase().includes(term)
        || (p.manufacturer || "").toLowerCase().includes(term);
    });
    const dir = sortDir === "asc" ? 1 : -1;
    const numericKeys = new Set(["quantity","reorderLevel","reorderQuantity","costPrice","sellingPrice"]);
    return [...filtered].sort((a, b) => {
      let av: any = (a as any)[sortKey];
      let bv: any = (b as any)[sortKey];
      if (sortKey === "expiry") { av = new Date(av).getTime() || 0; bv = new Date(bv).getTime() || 0; }
      else if (numericKeys.has(sortKey)) { av = Number(av) || 0; bv = Number(bv) || 0; }
      else { av = String(av ?? "").toLowerCase(); bv = String(bv ?? "").toLowerCase(); }
      if (av < bv) return -1 * dir;
      if (av > bv) return 1 * dir;
      return 0;
    });
  }, [shown, q, cat, filter, supFilter, expFilter, moveFilter, velocity, sortKey, sortDir, showArchived, isExpiryFilter]);

  const PAGE_SIZE = 50;
  const [page, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageList = useMemo(
    () => list.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [list, safePage]
  );
  useEffect(() => { setPage(1); }, [q, cat, filter, supFilter, expFilter, moveFilter, showArchived, showAll]);
  // STEP 37d-5b: another branch chosen at the top: back to that branch's own list
  useEffect(() => { setShowAll(false); }, [stockBranch?.id]);

  const openNew = () => {
    setBranchPriceText(""); setBranchPriceWas(null); // STEP 37d-5b
    setEditing(null); setNewBatchOf(null); setDraft(empty); setSelectedNeml(null); // STEP 37d-2b: + setNewBatchOf
    setNemlResults([]); setNemlOpen(false); setNewCat(""); // STEP 25d
    setOpen(true);
  };
  const openEdit = (shownP: Product) => {
    const p = forEdit(shownP); // STEP 37d-5b: the product's own price in the form; the branch's below it
    setBranchPriceWas(shownP.sharedPrice !== undefined ? shownP.sellingPrice : null);
    setBranchPriceText(shownP.sharedPrice !== undefined ? String(shownP.sellingPrice) : "");
    setEditing(p); setNewBatchOf(null); setDraft({ ...p, itemType: p.itemType || "pharmaceutical" }); // STEP 37d-2b: + setNewBatchOf
    setSelectedNeml(null); setNemlResults([]); setNemlOpen(false); setNewCat(""); // STEP 25d
    setOpen(true);
  };
  // STEP 37d-2b: a new batch (or a different expiry) of a drug already in the
  // list is its own entry, so each batch keeps its own expiry (expiry alerts,
  // disposal report, Poisons Register). The form opens with the drug's details
  // copied from the entry; batch, expiry and quantity are left for the person.
  // Its stock goes into the branch chosen at the top, as for any new product.
  const openNewBatch = (p: Product) => {
    setReceiveFor(null);
    setEditing(null);
    setNewBatchOf(p);
    setDraft({
      ...empty,
      name: p.name, generic: p.generic, nafdac: p.nafdac, packSize: p.packSize,
      costPrice: p.costPrice ?? empty.costPrice, sellingPrice: p.sharedPrice ?? p.sellingPrice, // STEP 37d-5b: the product's own price
      supplier: p.supplier, supplierId: p.supplierId, category: p.category, description: p.description,
      controlled: p.controlled, barcode: p.barcode, nemlDrugId: p.nemlDrugId, itemType: p.itemType || "pharmaceutical",
      manufacturer: p.manufacturer || "", countryOfSource: p.countryOfSource || "",
      reorderLevel: p.reorderLevel, reorderQuantity: p.reorderQuantity,
      shelfAisle: p.shelfAisle || "", shelfShelf: p.shelfShelf || "", shelfBin: p.shelfBin || "",
      batch: "", expiry: "", quantity: 0, lastRestocked: format(new Date(), "yyyy-MM-dd"),
    });
    setSelectedNeml(null); setNemlResults([]); setNemlOpen(false); setNewCat("");
    setOpen(true);
  };
  // STEP 37d-2: a change is saved in two parts: the product's own details
  // (shared by every branch) and this branch's figures (stock, reorder level and
  // quantity, shelf, last restocked) through the database's stock check. The
  // stock figure is only saved if nobody sold or changed it since the form was
  // opened; otherwise nothing is saved and the person is told.
  const performSave = async () => {
    if (saving) return;
    const final = { ...draft };
    if (final.supplierId) {
      const s = suppliers.find((x) => x.id === final.supplierId);
      if (s) final.supplier = s.name;
    }
    if (!editing) {
      store.addProduct(stockLocked ? { ...final, quantity: 0 } : final, stockBranch?.id ?? null);
      // STEP 37d-5b: a new product goes into one branch's list (with "All branches": the Main branch's)
      toast.success(stockLocked ? "Product added to the Main branch's list with no stock. Choose a branch at the top to receive its stock."
        : newBatchOf ? `New batch added${branch.multi && stockBranch ? ` in ${stockBranch.name}` : ""}` // STEP 37d-2b
        : branch.multi && stockBranch ? `Product added to ${stockBranch.name}'s list` : "Product added");
      setNewBatchOf(null);
      setOpen(false);
      setDupWarn(null);
      return;
    }
    // STEP 37d-5b: the branch's own price (the Owner, not the Main branch); empty = the selling price
    let priceChange: { value: number | null } | null = null;
    if (canPrice && stockBranch) {
      const t = branchPriceText.trim().replace(/[₦,\s]/g, "");
      const v = t === "" ? null : Number(t);
      if (v !== null && (!Number.isFinite(v) || v < 0 || v > 100_000_000)) {
        toast.error(`The ${stockBranch.name} price must be a number between 0 and 100,000,000, or empty to use the selling price.`, { duration: 8000 });
        return;
      }
      const next = v === null ? null : Math.round(v * 100) / 100;
      if (next !== branchPriceWas) priceChange = { value: next };
    }
    const own: Record<string, unknown> = {};
    const after = final as Record<string, unknown>;
    const before = editing as unknown as Record<string, unknown>;
    for (const k of Object.keys(after)) {
      if (BRANCH_KEYS.has(k) || k === "id") continue;
      if (!sameValue(after[k], before[k])) own[k] = after[k];
    }
    // the branches have not loaded: the product's own details can be saved, but
    // not a change to stock, reorder levels, shelf or last restocked
    if (!branch.loaded) {
      const branchChanged = [...BRANCH_KEYS].some((k) => !sameValue(after[k], before[k]));
      if (branchChanged) { toast.error(`Not saved: ${BRANCHES_NOT_LOADED}`, { duration: 10000 }); return; }
    }
    let change: StockChange | null = null;
    if (!stockLocked && stockBranch) {
      const c: StockChange = { productId: editing.id };
      if (!sameValue(final.quantity, editing.quantity)) { c.quantity = Number(final.quantity) || 0; c.expectedQuantity = editing.quantity; }
      if (!sameValue(final.reorderLevel, editing.reorderLevel)) c.reorderLevel = Number(final.reorderLevel) || 0;
      if (!sameValue(final.reorderQuantity, editing.reorderQuantity)) c.reorderQuantity = Number(final.reorderQuantity) || 0;
      if (!sameValue(final.shelfAisle, editing.shelfAisle)) c.shelfAisle = final.shelfAisle || null;
      if (!sameValue(final.shelfShelf, editing.shelfShelf)) c.shelfShelf = final.shelfShelf || null;
      if (!sameValue(final.shelfBin, editing.shelfBin)) c.shelfBin = final.shelfBin || null;
      if (!sameValue(final.lastRestocked, editing.lastRestocked)) c.lastRestocked = final.lastRestocked || null;
      if (Object.keys(c).length > 1) change = c;
    }
    setSaving(true);
    try {
      if (change) {
        const r = await store.changeStock(stockBranch!.id, [change], "Edited in Inventory");
        if (!r.ok) {
          toast.error(`Not saved: ${r.error}`, { duration: 10000 });
          // the figures behind the form are brought up to date (your changes stay in
          // the form), so pressing Save again compares with the stock as it is now
          await store.refreshNow();
          const fresh = store.branchProduct(editing.id);
          if (fresh) setEditing(forEdit(fresh)); // STEP 37d-5b: the product's own price, as in the form
          return;
        }
      }
      if (Object.keys(own).length > 0) store.updateProduct(editing.id, own as Partial<Product>);
      // STEP 37d-5b: the branch price last. If it is refused, the other changes are
      // already saved, so the form closes and says so (opening it again shows the state).
      if (priceChange && stockBranch) {
        const r = await store.setBranchPrice(stockBranch.id, editing.id, priceChange.value);
        if (!r.ok) {
          toast.error(`${change || Object.keys(own).length > 0 ? "The other changes were saved, but the" : "The"} ${stockBranch.name} price was not saved: ${r.error}`, { duration: 10000 });
          setOpen(false);
          setDupWarn(null);
          return;
        }
      }
      toast.success(change || Object.keys(own).length > 0 || priceChange ? "Product updated" : "Nothing changed");
      setOpen(false);
      setDupWarn(null);
    } finally {
      setSaving(false);
    }
  };
  const save = () => {
    if (!draft.name || !draft.expiry) { toast.error("Name and expiry are required"); return; }
    // STEP 18 (Nov 2026): manufacturer is REQUIRED for new products (it is on
    // every pack, and NAFDAC's disposal inventory asks for it). Older products
    // without one can still be saved — the form shows a warning instead, so a
    // quick stock edit is never blocked. CSV import stays lenient; the
    // "Missing manufacturer" filter finds those products afterwards.
    if (!editing && !(draft.manufacturer || "").trim()) {
      toast.error("Manufacturer is required for new products — it is printed on the pack.");
      return;
    }
    if (!editing) {
      const name = draft.name.trim().toLowerCase();
      const batch = (draft.batch || "").trim().toLowerCase();
      // STEP 37d-2b: a new batch must differ from the entry it was started from
      if (newBatchOf && batch === (newBatchOf.batch || "").trim().toLowerCase() && (draft.expiry || "") === (newBatchOf.expiry || "")) {
        toast.error("This is the same batch and expiry as the existing entry. Close this form and use Receive stock on that entry instead.", { duration: 10000 });
        return;
      }
      // STEP 37d-2b: for a new batch, warn only when that batch number is already in the list
      const dups = allProducts.filter((p) => p.name.trim().toLowerCase() === name // STEP 37d-5b: the whole list, not just this branch's
        && (!newBatchOf || (batch !== "" && (p.batch || "").trim().toLowerCase() === batch)));
      if (dups.length > 0) { setDupWarn(dups); return; }
    }
    void performSave();
  };

  // STEP 37d-2c: the square GS1 code also gives the batch and expiry, filled
  // in when those fields are still empty (the barcode saved is the product number)
  const onBarcodeScanned = (barcode: string) => {
    const scan = parseScan(barcode);
    setDraft((d) => ({
      ...d,
      barcode: scan.code,
      ...(scan.isGs1 && scan.batch && !scan.batchUncertain && !d.batch ? { batch: scan.batch } : {}),
      ...(scan.isGs1 && scan.expiry && !d.expiry ? { expiry: scan.expiry } : {}),
    }));
    toast.success(scan.isGs1 ? `Square code read: barcode ${scan.code}${scan.batch && !scan.batchUncertain ? `, batch ${scan.batch}` : ""}${scan.expiry ? `, expiry ${format(new Date(scan.expiry), "dd MMM yyyy")}` : ""} (empty fields filled)` : `Barcode scanned: ${scan.code}`);
  };

  const onBarcodeSearch = (barcode: string) => {
    const scan = parseScan(barcode);
    const match = shown.find((p) => sameBarcode(p.barcode, scan));
    // STEP 37d-5b: in the pharmacy's list but not in this branch's: show all products
    const elsewhere = !match && listMode ? allProducts.find((p) => sameBarcode(p.barcode, scan)) : undefined;
    if (match) {
      setQ(match.name);
      toast.success(`Found: ${match.name}`);
    } else if (elsewhere) {
      setShowAll(true);
      setQ(elsewhere.name);
      toast.info(`${elsewhere.name} is not in ${stockBranch?.name}'s list: showing all products`);
    } else {
      setQ(scan.code);
      toast.info(`Barcode ${scan.code} — no exact match, showing search results`);
    }
  };

  // STEP 37d-2c: "Scan to receive". One scan of a pack opens the right form:
  //   * the square code with a batch already in the list -> Receive stock for that batch
  //   * the square code with a new batch -> Add new batch, with the batch and expiry filled
  //   * a drug not in the list yet -> Add product, with the barcode (and batch, expiry) filled
  //   * a stripe barcode (no batch or expiry in it) -> Receive stock if the drug has one
  //     batch; otherwise the list shows its batches to choose from
  // Stock goes into the branch chosen at the top, as everywhere in Inventory.
  const handleScanReceive = (raw: string) => {
    setScanReceiveOpen(false);
    setScanText("");
    const scan = parseScan(raw);
    if (!scan.code) return;
    const fmt = (d: string) => format(new Date(d), "dd MMM yyyy");
    const batchKnown = !!scan.batch && !scan.batchUncertain;
    const matches = allProducts // STEP 37d-5b: the whole list (receiving puts it in this branch's list)
      .filter((p) => sameBarcode(p.barcode, scan) && p.active !== false)
      .sort((a, b) => (b.expiry || "").localeCompare(a.expiry || ""));
    if (matches.length === 0) {
      openNew();
      setDraft((d) => ({ ...d, barcode: scan.code, ...(batchKnown ? { batch: scan.batch! } : {}), ...(scan.expiry ? { expiry: scan.expiry } : {}) }));
      toast.info(`Not in Inventory yet — add it. Filled from the pack: barcode${batchKnown ? `, batch ${scan.batch}` : ""}${scan.expiry ? `, expiry ${fmt(scan.expiry)}` : ""}.`, { duration: 8000 });
      return;
    }
    if (scan.batch) {
      const same = matches.find((p) => sameBatch(p.batch, scan));
      if (same) {
        setReceiveFor(same);
        setReceiveQty(same.reorderQuantity || 0);
        if (scan.expiry && same.expiry && scan.expiry !== same.expiry) {
          toast.warning(`The pack says expiry ${fmt(scan.expiry)}, but batch ${same.batch} is saved with ${fmt(same.expiry)}. Check the pack, and correct the entry if it is wrong.`, { duration: 12000 });
        }
        return;
      }
      openNewBatch(matches[0]);
      setDraft((d) => ({ ...d, ...(batchKnown ? { batch: scan.batch! } : {}), ...(scan.expiry ? { expiry: scan.expiry } : {}) }));
      toast.info(batchKnown
        ? `New batch of ${matches[0].name}: batch ${scan.batch}${scan.expiry ? `, expiry ${fmt(scan.expiry)}` : ""} filled from the pack. Enter the quantity.`
        : `New batch of ${matches[0].name}: type the batch number from the pack (your scanner joined it to the next field).`, { duration: 8000 });
      return;
    }
    if (matches.length === 1) {
      setReceiveFor(matches[0]);
      setReceiveQty(matches[0].reorderQuantity || 0);
      toast.info("This barcode has no batch or expiry in it: check them on the pack. If they are different, use “New batch or a different expiry?”.", { duration: 8000 });
      return;
    }
    setQ(matches[0].name);
    toast.info(`${matches.length} batches of ${matches[0].name}: press Receive stock on the batch in your hand, or add a new batch.`, { duration: 8000 });
  };

  const onExpiryScanConfirmed = (result: {
    expiryDate: string;
    productName?: string;
    nafdac?: string;
    batchNo?: string;
  }) => {
    setDraft((d) => ({
      ...d,
      expiry: result.expiryDate,
      ...(result.productName && !d.name ? { name: result.productName } : {}),
      ...(result.nafdac && !d.nafdac ? { nafdac: result.nafdac } : {}),
      ...(result.batchNo && !d.batch ? { batch: result.batchNo } : {}),
    }));
    toast.success("Expiry date filled from scan");
  };

  const exportCSV = () => {
    const headers = [...CSV_HEADERS]; // STEP 37d-2b: the same headings as the template
    const rows = shown.map((p) => headers.map((h) => JSON.stringify((p as any)[h] ?? "")).join(",")); // STEP 37d-5b: the list shown
    const csv = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `inventory-${format(new Date(), "yyyy-MM-dd")}.csv`; a.click();
  };
  // STEP 37d-2b: CSV import in two stages. (1) The file is read and EVERY row is
  // checked: headings in any usual form ("Expiry date", "Selling price", ...),
  // dates as written in Nigeria (30/06/2028 = 30 June), prices with ₦ or commas.
  // (2) A preview says what will happen. Nothing is saved while any row has a
  // problem, so a file is never half-imported (importing it again after a fix
  // would otherwise add the good rows' stock twice). Imported stock goes into
  // the branch chosen at the top (not possible with "All branches").
  const importCSV = (file: File) => {
    if (stockLocked) { toast.error("Choose a branch at the top first: imported stock goes into one branch."); return; }
    const importBranch = stockBranch;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || "");
      const allLines = text.split(/\r?\n/);
      const headLine = allLines.findIndex((l) => l.trim() !== "");
      if (headLine < 0) { toast.error("The file is empty"); return; }
      const splitCsv = (ln: string) =>
        (ln.match(/("([^"]|"")*"|[^,]*)(,|$)/g) || []).map((c) => c.replace(/,$/, "").replace(/^"|"$/g, "").replace(/""/g, '"'));
      const fields = splitCsv(allLines[headLine]).map((h) => CSV_ALIASES[csvKey(h)] ?? null);
      if (!fields.includes("name")) {
        toast.error("The file has no \"name\" column. Start from the CSV template (button next to Import CSV) and keep its headings.", { duration: 10000 });
        return;
      }
      const problems: string[] = [];
      const rows: { row: Omit<Product, "id">; line: number }[] = [];
      let noCategory = 0;
      for (let i = headLine + 1; i < allLines.length; i++) {
        const cols = splitCsv(allLines[i]).map((c) => c.trim());
        if (cols.every((c) => c === "")) continue; // a blank row
        const line = i + 1;
        const r: any = { ...empty, category: "", packSize: "", costPrice: 0, sellingPrice: 0 }; // no made-up category or pack size
        let controlled: boolean | undefined;
        let dateBad = false;
        const bad = (msg: string) => problems.push(`Row ${line}: ${msg}`);
        fields.forEach((f, j) => {
          if (!f) return;
          const v = cols[j] ?? "";
          if (CSV_NUMBERS.has(f)) {
            if (v === "") return;
            const n = csvNumber(v);
            if (n === null || n < 0 || ((f === "quantity" || f === "reorderLevel" || f === "reorderQuantity") && !Number.isInteger(n))) bad(`${CSV_LABEL[f]} "${v}" is not a valid number`);
            else r[f] = n;
          } else if (f === "expiry" || f === "lastRestocked") {
            if (v === "") return;
            const d = csvDate(v);
            if (!d) { bad(`${CSV_LABEL[f]} "${v}" is not a real date (write 2028-06-30 or 30/06/2028)`); if (f === "expiry") dateBad = true; }
            else r[f] = d;
          } else if (f === "controlled") {
            const t = v.toLowerCase();
            if (t === "") return;
            if (["yes", "y", "true", "1"].includes(t)) controlled = true;
            else if (["no", "n", "false", "0"].includes(t)) controlled = false;
            else bad(`controlled "${v}" must be yes or no`);
          } else {
            r[f] = v;
          }
        });
        if (!String(r.name || "").trim()) { bad("the name is missing"); continue; }
        if (!r.expiry && !dateBad) bad(`the expiry date of ${r.name} is missing`);
        if (!r.category) { r.category = "Others"; noCategory++; }
        r.controlled = controlled ?? r.category === "Controlled Substances";
        rows.push({ row: r as Omit<Product, "id">, line });
      }
      const keyOf = (p: { name: string; batch?: string; expiry?: string }) => {
        const name = p.name.trim().toLowerCase();
        const batch = (p.batch || "").trim().toLowerCase();
        const expiry = (p.expiry || "").trim();
        if (batch) return `${name}__batch:${batch}`;
        if (expiry) return `${name}__exp:${expiry}`;
        return name;
      };

      const grouped = new Map<string, Omit<Product, "id">>();
      let mergedRows = 0;
      for (const { row } of rows) {
        const key = keyOf(row);
        const existing = grouped.get(key);
        if (existing) { existing.quantity += row.quantity; mergedRows++; }
        else grouped.set(key, { ...row });
      }

      const existingByKey = new Map(allProducts.map((p) => [keyOf(p), p])); // STEP 37d-5b: the whole list (restocking puts it in this branch's list)
      const toCreate: Omit<Product, "id">[] = [];
      const restock: { productId: string; qty: number }[] = []; // STEP 37d-2: sent in one change below
      let restockedQty = 0;
      let newBatchCount = 0;
      let expired = 0;
      grouped.forEach((row, key) => {
        if (row.expiry && row.expiry < format(new Date(), "yyyy-MM-dd")) expired++;
        const match = existingByKey.get(key);
        if (match) {
          if (row.quantity > 0) {
            restock.push({ productId: match.id, qty: row.quantity });
            restockedQty += row.quantity;
          }
        } else {
          toCreate.push(row);
          if (allProducts.some((p) => p.name.trim().toLowerCase() === row.name.trim().toLowerCase())) {
            newBatchCount++;
          }
        }
      });
      if (problems.length === 0 && toCreate.length === 0 && restock.length === 0) {
        toast.error("Nothing to import — the file had no usable rows");
        return;
      }
      setImportPlan({
        fileName: file.name, branchId: importBranch?.id, branchName: branch.multi ? importBranch?.name : undefined,
        toCreate, restock, restockedQty, newBatchCount, mergedRows, noCategory, expired, problems,
        sample: rows.slice(0, 5).map(({ row }) => row),
      });
    };
    reader.readAsText(file);
  };
  // STEP 37d-2b: stage 2, after the person has seen the preview
  const runImport = async () => {
    const plan = importPlan;
    if (!plan || importing || plan.problems.length > 0) return;
    setImporting(true);
    try {
      if (plan.restock.length > 0) {
        const r = await store.receiveStockMany(plan.restock, plan.branchId, "CSV import");
        if (!r.ok) { toast.error(`Import stopped — nothing was saved: ${r.error}`, { duration: 10000 }); return; }
      }
      if (plan.toCreate.length > 0) {
        const r = await store.importProducts(plan.toCreate, plan.branchId ?? null);
        if (!r.ok) { toast.error(plan.restock.length > 0 ? `The restocking was saved, but the new products were not: ${r.error}` : r.error, { duration: 10000 }); return; }
      }
      const parts: string[] = [];
      const brandNewCount = plan.toCreate.length - plan.newBatchCount;
      if (brandNewCount > 0) parts.push(`${brandNewCount} new product${brandNewCount === 1 ? "" : "s"} added`);
      if (plan.newBatchCount > 0) parts.push(`${plan.newBatchCount} new batch${plan.newBatchCount === 1 ? "" : "es"} of existing drugs added`);
      if (plan.restock.length > 0) parts.push(`${plan.restock.length} batch${plan.restock.length === 1 ? "" : "es"} restocked (+${plan.restockedQty} total units)`);
      toast.success(parts.join(" · ") + (plan.branchName ? ` — in ${plan.branchName}` : ""));
      setImportPlan(null);
    } finally {
      setImporting(false);
    }
  };
  // STEP 37d-5b: adds products from the pharmacy's list to this branch's list
  // (with no stock), or takes products with none left off it
  const changeList = async (add: string[], remove: string[], name?: string): Promise<boolean> => {
    if (!stockBranch || listBusy) return false;
    setListBusy(true);
    const r = await store.setBranchProducts(stockBranch.id, add, remove);
    setListBusy(false);
    if (r.ok === false) { toast.error(`${stockBranch.name}'s list was not changed: ${r.error}`, { duration: 10000 }); return false; }
    const n = add.length > 0 ? r.added : r.removed;
    const what = name && n === 1 ? name : `${n} product${n === 1 ? "" : "s"}`;
    toast.success(add.length > 0 ? `${what} added to ${stockBranch.name}'s list` : `${what} taken off ${stockBranch.name}'s list`);
    return true;
  };
  // the products the bulk buttons act on: those in the list shown (every page)
  const addable = listMode && showAll ? list.filter((p) => p.carried === false && p.active !== false).map((p) => p.id) : [];
  const removable = listMode && !showAll && filter === "out" ? list.filter((p) => p.carried !== false && p.quantity === 0).map((p) => p.id) : [];

  // STEP 37d-2b: an empty file with the headings the import reads
  const downloadTemplate = () => {
    const blob = new Blob([CSV_HEADERS.join(",") + "\r\n"], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = "pharmaguard_inventory_template.csv"; a.click();
  };

  return (
    <div className="flex flex-col gap-3 lg:h-full lg:min-h-0">
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div>
          <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Inventory</h1>
          <p className="text-sm text-muted-foreground">
            {canEdit ? "Manage products, batches, stock and expiry" : "Products, batches, stock and expiry" /* STEP 34d */}
          </p>
          {/* STEP 37d-2: which branch's stock is shown */}
          {branch.multi && (
            <p className="mt-1 flex items-start gap-1.5 text-xs text-muted-foreground">
              <Building2 className="mt-px h-3.5 w-3.5 shrink-0" />
              {/* STEP 37d-3b (mobile check): one piece of text, so on a phone it wraps as a
                  sentence (the branch name used to stand apart in its own column) */}
              <span>{stockLocked
                ? "All branches: every product, with the stock of every branch added up. Choose a branch at the top to change stock."
                : stockBranch ? <>Products, stock, prices and shelf locations of <span className="font-medium text-foreground">{stockBranch.name}</span>. Each branch has its own product list.{/* STEP 37d-5b */}</> : null}</span>
            </p>
          )}
          {!canEdit && ( /* STEP 34d */
            <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              {isApiClient /* STEP 36f */
                ? "View only. This pharmacy's products are managed through the PharmaGuard API."
                : "View only. The Owner and Pharmacists add products, receive stock and make changes."}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {canEdit && ( /* STEP 34d */
            stockLocked || importing ? ( /* STEP 37d-2: imported stock goes into one branch */
              <Button variant="outline" size="sm" disabled title={importing ? "Importing…" : "Choose a branch at the top first"}>
                <Upload className="mr-2 h-4 w-4" />{importing ? "Importing…" : "Import CSV"}
              </Button>
            ) : (
            <label className="cursor-pointer">
              <input type="file" accept=".csv" className="hidden" onChange={(e) => { if (e.target.files?.[0]) importCSV(e.target.files[0]); e.target.value = ""; }} />
              <Button variant="outline" size="sm" asChild><span><Upload className="mr-2 h-4 w-4" />Import CSV</span></Button>
            </label>
            )
          )}
          {canEdit && <Button variant="outline" size="sm" onClick={downloadTemplate} title="An empty CSV file with the headings Import CSV reads (STEP 37d-2b)"><Download className="mr-2 h-4 w-4" />CSV template</Button>}
          <Button variant="outline" size="sm" onClick={exportCSV}><Download className="mr-2 h-4 w-4" />Export CSV</Button>
          {canEdit && ( /* STEP 37d-2c */
            <Button variant="outline" size="sm" disabled={stockLocked} title={stockLocked ? "Choose a branch at the top first" : "Scan a pack with a barcode scanner or the phone camera"}
              onClick={() => { setScanText(""); setScanReceiveOpen(true); }}>
              <ScanLine className="mr-2 h-4 w-4" />Scan to receive
            </Button>
          )}
          {canEdit && <Button size="sm" onClick={openNew}><Plus className="mr-2 h-4 w-4" />Add Product</Button>}
        </div>
      </div>

      <Card className="flex flex-col shadow-card lg:min-h-0 lg:flex-1">
        <CardHeader className="shrink-0 px-4 pt-4 pb-3">
          <div className="flex flex-col gap-2">
            {/* STEP 37d-5b: flex-wrap: on a phone the All products button gets a line of its own */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1">
                <Search className="absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input placeholder="Search by name, generic, NAFDAC, batch, shelf location..." className="pl-8" value={q} onChange={(e) => setQ(e.target.value)} />
              </div>
              <Button variant="outline" size="icon" className="shrink-0" title="Scan barcode to search" onClick={() => setBarcodeSearchOpen(true)}>
                <ScanLine className="h-4 w-4" />
              </Button>
              {canEdit && listMode && ( /* STEP 37d-5b: the rest of the pharmacy's list, to add from (in the search row so it is seen on a phone too) */
                <Button
                  variant={showAll ? "default" : "outline"}
                  className="w-full shrink-0 gap-1.5 px-3 sm:w-auto"
                  aria-pressed={showAll}
                  onClick={() => setShowAll((v) => !v)}
                  title={showAll ? `Show only ${stockBranch?.name}'s products` : `All products: also show those ${stockBranch?.name} does not have, to add them to its list`}
                >
                  <ListPlus className="h-4 w-4" />
                  All products
                </Button>
              )}
            </div>
            {/* FIX (layout density): previously a grid that wrapped onto a
                second row on mid-width screens ("Show archived" ended up
                stranded alone below the other filters) and a separate
                2-column grid hack for mobile. Replaced with a single
                horizontally-scrollable row — the same interaction pattern
                the product table below already uses — so filters never
                wrap into an uneven multi-row layout at any width; if they
                don't all fit, the row scrolls instead. */}
            <div className="flex items-center gap-2 overflow-x-auto pb-0.5 [&::-webkit-scrollbar]:h-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-muted-foreground/30">
              <Select value={cat} onValueChange={setCat}>
                <SelectTrigger className="w-[150px] shrink-0"><SelectValue placeholder="Category" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Categories</SelectItem>
                  {CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={supFilter} onValueChange={setSupFilter}>
                <SelectTrigger className="w-[140px] shrink-0"><SelectValue placeholder="Supplier" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Suppliers</SelectItem>
                  {suppliers.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={expFilter} onValueChange={setExpFilter}>
                <SelectTrigger className="w-[130px] shrink-0"><SelectValue placeholder="Expiry" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All expiry</SelectItem>
                  <SelectItem value="green">Safe (&gt;6mo)</SelectItem>
                  <SelectItem value="yellow">1–6 months</SelectItem>
                  <SelectItem value="red">≤30 days / Expired</SelectItem>
                </SelectContent>
              </Select>
              <Select value={moveFilter} onValueChange={setMoveFilter}>
                <SelectTrigger className="w-[125px] shrink-0"><SelectValue placeholder="Movement" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All movement</SelectItem>
                  <SelectItem value="Fast">Fast</SelectItem>
                  <SelectItem value="Medium">Medium</SelectItem>
                  <SelectItem value="Slow">Slow</SelectItem>
                </SelectContent>
              </Select>
              <Select value={filter} onValueChange={(v) => setParams(v === "all" ? {} : { filter: v })}>
                <SelectTrigger className="w-[170px] shrink-0"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All items</SelectItem>
                  <SelectItem value="healthy">Healthy stock</SelectItem>{/* STEP 37d-5b */}
                  <SelectItem value="low">Low stock</SelectItem>
                  <SelectItem value="out">Out of stock</SelectItem>{/* STEP 37d-5b */}
                  {/* STEP 23a: expiry filters match the Dashboard (stock > 0, incl. archived) */}
                  <SelectItem value="expired">Expired (in stock)</SelectItem>
                  <SelectItem value="exp30">Expiring ≤30 days</SelectItem>
                  <SelectItem value="exp60">Expiring 31–60 days</SelectItem>
                  <SelectItem value="exp90">Expiring 61–90 days</SelectItem>
                  <SelectItem value="near">Expiring within 90 days</SelectItem>
                  <SelectItem value="controlled">Controlled drugs</SelectItem>
                  <SelectItem value="nomanufacturer">Missing manufacturer</SelectItem>
                  <SelectItem value="noexpiry">Missing expiry date</SelectItem>{/* STEP 31g */}
                </SelectContent>
              </Select>
              <div className="h-6 w-px shrink-0 bg-border" />
              <Button
                variant={showArchived && !isExpiryFilter ? "default" : "outline"}
                size="sm"
                className="shrink-0 gap-1.5"
                onClick={() => setShowArchived((v) => !v)}
                disabled={isExpiryFilter /* STEP 23a: expiry filters always include archived */}
                title={isExpiryFilter
                  ? "Expiry filters already include archived products (labelled \"Archived\")"
                  : "Products with sales or dispense history are archived instead of deleted"}
              >
                <Archive className="h-3.5 w-3.5" />
                {showArchived ? "Archived" : "Archive"}
              </Button>
            </div>
            {/* STEP 37d-5b: what the new filters count, and the list actions */}
            {filter === "healthy" && (
              <p className="text-[11px] text-muted-foreground">Healthy stock: above its reorder level, and its expiry date more than {HEALTHY_DAYS} days away. Products with no expiry date on file are not counted.</p>
            )}
            {filter === "out" && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                <span>Out of stock: none left{listMode && stockBranch ? ` in ${stockBranch.name}` : ""}.</span>
                {canEdit && removable.length > 0 && (
                  <Button variant="link" size="sm" className="h-auto px-0 text-[11px]" disabled={listBusy} onClick={() => setBulk({ kind: "remove", ids: removable })}>
                    <ListMinus className="mr-1 h-3 w-3" />Take these {removable.length} off {stockBranch?.name}'s list
                  </Button>
                )}
              </div>
            )}
            {listMode && showAll && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-dashed px-2 py-1.5 text-[11px] text-muted-foreground">
                <span>All the pharmacy's products. Those marked <span className="font-medium text-foreground">Not in list</span> are not in {stockBranch?.name}'s list: add them, or receive stock for them (that adds them too). Press <span className="font-medium text-foreground">All products</span> again for {stockBranch?.name}'s own list.</span>
                {canEdit && addable.length > 0 && (
                  <Button variant="link" size="sm" className="h-auto px-0 text-[11px]" disabled={listBusy} onClick={() => setBulk({ kind: "add", ids: addable })}>
                    <ListPlus className="mr-1 h-3 w-3" />Add the {addable.length} not in {stockBranch?.name} to its list
                  </Button>
                )}
              </div>
            )}
            {/* STEP 23a: explain the expiry-filter rule so the count is trusted */}
            {isExpiryFilter && (
              <p className="text-[11px] text-muted-foreground">
                Same rule as the Dashboard alerts: only stock above 0, and both active and archived products (archived ones are labelled).
              </p>
            )}
          </div>
        </CardHeader>
        <CardContent className="p-0 lg:min-h-0 lg:flex-1 lg:overflow-hidden">
          <Table
            // FIX ("hanging"/cut-off table): this was min-w-[1050px] with
            // 11 columns each carrying their own fixed min-w-[Npx], summing
            // to ~1160px. On a real layout (sidebar + padding eating into
            // the viewport) that regularly exceeded the available width,
            // so the table silently overflowed — Movement got cut mid-row
            // and Cost/Price/Supplier/actions were scrolled off entirely,
            // which is what looked like a floating/unfinished panel rather
            // than a table using the space it had. Switched to
            // table-fixed with percentage column widths (below) so on any
            // normal desktop width the table fills the container edge to
            // edge with every column visible. min-w-[880px] is kept only
            // as a floor for genuinely narrow/mobile viewports, where the
            // existing horizontal-scroll wrapper takes over exactly as it
            // did before — that behavior is unchanged.
            className="w-full min-w-[880px] table-fixed"
            containerClassName="w-full overflow-x-auto lg:h-full lg:overflow-y-scroll [&::-webkit-scrollbar]:h-2.5 [&::-webkit-scrollbar]:w-2.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-muted-foreground/40"
          >
              <colgroup>
                {/* STEP 36f: 9 columns instead of 11 (8 instead of 10 without the actions
                    column). The expiry status now sits under the expiry date, and the reorder
                    level under the stock number, so the freed space goes to the product name.
                    Before, product names were cut off in most rows, the status pill spilled
                    into the Stock column, and the Stock/Reorder headings overlapped.
                    Without the actions column (view only), its 9% goes to Product (+6) and
                    Supplier (+3); Supplier is then the last column (see STEP 34d). */}
                <col style={{ width: canEdit ? "23%" : "29%" }} />
                <col style={{ width: "11%" }} />
                <col style={{ width: "14%" }} />
                <col style={{ width: "9%" }} />
                <col style={{ width: "9%" }} />
                <col style={{ width: "8%" }} />
                <col style={{ width: "9%" }} />
                <col style={{ width: canEdit ? "8%" : "11%" }} />
                {canEdit && <col style={{ width: "9%" }} />}
              </colgroup>
              <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_0_0_hsl(var(--border))]">
                <TableRow className="hover:bg-transparent">
                  {(() => {
                    const SortBtn = ({ k, label, align = "left" }: { k: SortKey; label: string; align?: "left" | "right" }) => (
                      <button
                        type="button"
                        onClick={() => toggleSort(k)}
                        className={cn(
                          "inline-flex items-center gap-1 hover:text-foreground transition-colors",
                          align === "right" && "justify-end w-full",
                          sortKey === k && "text-foreground font-semibold"
                        )}
                      >
                        {label}
                        {sortKey === k
                          ? (sortDir === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)
                          : <ArrowUpDown className="h-3 w-3 opacity-40" />}
                      </button>
                    );
                    return <>
                      {/* STEP 36f: no separate Status and Reorder headings (see the colgroup);
                          px-3 instead of px-4 on the narrow columns so headings and values fit */}
                      <TableHead className="pl-4"><SortBtn k="name" label="Product" /></TableHead>
                      <TableHead className="px-3"><SortBtn k="batch" label="Batch" /></TableHead>
                      <TableHead className="px-3"><SortBtn k="expiry" label="Expiry" /></TableHead>
                      <TableHead className="px-3 text-right"><SortBtn k="quantity" label="Stock" align="right" /></TableHead>
                      <TableHead className="px-3">Movement</TableHead>
                      <TableHead className="px-3 text-right"><SortBtn k="costPrice" label="Cost" align="right" /></TableHead>
                      <TableHead className="px-3 text-right"><SortBtn k="sellingPrice" label="Price" align="right" /></TableHead>
                      <TableHead className="px-3"><SortBtn k="supplier" label="Supplier" /></TableHead>
                      {canEdit && <TableHead className="px-3"></TableHead>}
                    </>;
                  })()}
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.length === 0 && (
                  <TableRow><TableCell colSpan={canEdit ? 9 : 8} /* STEP 36f */ className="py-8 text-center text-sm text-muted-foreground">
                    {listMode && !showAll && products.length === 0 && stockBranch /* STEP 37d-5b: a new branch starts empty */
                      ? <span className="mx-auto block max-w-md whitespace-normal">{stockBranch.name} has no products yet. {canEdit
                          ? <>Receive stock for it (Scan to receive or Import CSV), add a new product, or press <span className="font-medium text-foreground">All products</span> to add drugs from the pharmacy's list.</>
                          : "The Owner or a Pharmacist adds them."}</span>
                      : "No products found"}
                  </TableCell></TableRow>
                )}
                {pageList.map((p) => {
                  // STEP 31g: a product without an expiry date has no tier and no day count
                  const known = hasExpiry(p);
                  const tier = known ? expiryTier(p.expiry) : null;
                  const days = known ? daysUntil(p.expiry) : 0;
                  const notHere = p.carried === false; // STEP 37d-5b: not in this branch's list ("All products")
                  const low = !notHere && p.quantity <= p.reorderLevel;
                  const sold30 = velocity.get(p.id) || 0;
                  const speed = movementSpeed(sold30);
                  const tierLabel = !tier ? "No expiry" : tier === "red" ? (days < 0 ? "Expired" : "Critical") : tier === "yellow" ? "Warning" : "Safe";
                  const shelfLoc = formatShelfLocation(p);
                  // FIX (controlled-drug location compliance nudge):
                  // controlled substances are the one product category where
                  // "we know exactly where this is" carries real regulatory
                  // weight — this flags controlled products with NO shelf
                  // location recorded at all, distinct from the general
                  // shelf-location feature which is opt-in for every other
                  // product. Not enforced (location is still free text, not
                  // validated against a designated secure-storage setting),
                  // just a visible prompt to fill it in for exactly the
                  // products where it matters most.
                  const controlledMissingLocation = !!p.controlled && !shelfLoc && p.carried !== false; // STEP 37d-5b: not for a product this branch does not carry
                  return (
                    <TableRow key={p.id} className={cn(low && "bg-destructive/5 hover:bg-destructive/10", p.controlled && "border-l-4 border-l-destructive")}>
                      <TableCell className="pl-4 py-3.5">
                        <div className="font-medium flex items-center gap-1.5 leading-tight" title={p.name || "(unnamed product)"}>
                          <span className={cn("truncate", !p.name?.trim() && "italic text-muted-foreground font-normal")}>
                            {p.name?.trim() || "(unnamed product)"}
                          </span>
                          {p.itemType === "non_pharmaceutical" && <ShoppingBasket className="h-3.5 w-3.5 shrink-0 text-muted-foreground" title="Non-pharmaceutical item" />}
                          {p.controlled && <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-destructive" title="Controlled drug" />}
                          {/* STEP 36f: no low-stock triangle here any more; "Low" now sits next to
                              the stock number, and the triangle was cutting off the name */}
                        </div>
                        {/* STEP 36f: the "No location" and "Archived" labels moved from the
                            name's line to this second line, and never wrap. On the first
                            line they squeezed the name (cut off in most rows) and "No
                            location" broke onto two lines, making rows tall and uneven. */}
                        <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                          <span className="truncate">
                            {[p.category, p.generic, p.nafdac, p.packSize].filter(Boolean).join(" · ")}
                          </span>
                          {shelfLoc && (
                            <span className="inline-flex shrink-0 items-center gap-0.5">
                              <MapPin className="h-2.5 w-2.5" /> {shelfLoc}
                            </span>
                          )}
                          {controlledMissingLocation && (
                            <span
                              className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded border border-amber-500/40 bg-amber-500/10 px-1 py-0 text-[10px] font-medium text-amber-600 dark:text-amber-500"
                              title="Controlled drug with no shelf location recorded — consider recording where this is securely stored"
                            >
                              <MapPin className="h-2.5 w-2.5" /> No location
                            </span>
                          )}
                          {notHere && ( /* STEP 37d-5b */
                            <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded border border-dashed border-muted-foreground/50 px-1 py-0 text-[10px] font-medium text-muted-foreground"
                              title={`Not in ${stockBranch?.name}'s list`}>
                              Not in list
                            </span>
                          )}
                          {/* STEP 23a: label archived rows (they appear in the expiry filters) */}
                          {p.active === false && (
                            <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded border border-muted-foreground/40 bg-muted px-1 py-0 text-[10px] font-medium text-muted-foreground">
                              <Archive className="h-2.5 w-2.5" /> Archived
                            </span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="px-3 py-3.5 text-xs truncate" title={p.batch || undefined}>
                        {p.batch ? (
                          <span className="font-mono text-muted-foreground whitespace-nowrap">{p.batch}</span>
                        ) : (
                          <span className="text-muted-foreground/50">—</span>
                        )}
                      </TableCell>
                      {/* STEP 36f: the expiry status (Safe / Warning / Critical / Expired) is
                          shown under the date, in its colour, instead of in its own column */}
                      <TableCell className="px-3 py-3.5 text-xs whitespace-nowrap">
                        {known ? (
                          <>
                            <div>{format(new Date(p.expiry), "dd MMM yyyy")}</div>
                            <div className={cn("mt-0.5 flex min-w-0 items-center gap-1 text-[11px] font-medium",
                              tier === "red" ? "text-destructive" : tier === "yellow" ? "text-warning" : "text-success")}
                              title={`${tierLabel} · ${days < 0 ? `expired ${-days} days ago` : `${days} days left`}`}>
                              <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full",
                                tier === "red" ? "bg-destructive" : tier === "yellow" ? "bg-warning" : "bg-success")} />
                              <span className="truncate">{tierLabel} · {days < 0 ? `${-days}d ago` : `${days}d left`}</span>
                            </div>
                          </>
                        ) : (
                          /* STEP 31g: this line crashed the page for a product with no expiry date */
                          <span className="inline-flex items-center gap-1 font-medium text-warning" title="No expiry date on file — edit the product to add it">
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning" />
                            No expiry
                          </span>
                        )}
                      </TableCell>
                      {/* STEP 18b: the table uses fixed column widths, so the old
                          "LOW STOCK" label was wider than the Stock column and
                          spilled into the Reorder column. Now a short "Low" tag,
                          stacked under the number and right-aligned with it. */}
                      {/* STEP 36f: the reorder level is shown under the stock number instead
                          of in its own column; the "Low" tag moved next to the number */}
                      <TableCell className="px-3 py-3.5 text-right" title={notHere ? `Not in ${stockBranch?.name}'s list` : `Reorder level: ${p.reorderLevel}`}>
                        {notHere ? <span className="text-muted-foreground">—</span> : /* STEP 37d-5b */
                        <div className="flex flex-col items-end leading-tight">
                          <span className="inline-flex items-baseline gap-1">
                            {low && <span className="text-[10px] font-medium uppercase text-destructive">Low</span>}
                            <span className={cn("font-semibold tabular-nums", low && "text-destructive")}>{p.quantity}</span>
                          </span>
                          <span className="mt-0.5 max-w-full truncate text-[10px] tabular-nums text-muted-foreground">
                            reorder {p.reorderLevel}
                          </span>
                        </div>}
                      </TableCell>
                      <TableCell className="px-3 py-3.5">
                        {notHere ? <span className="text-muted-foreground">—</span> : <>{/* STEP 37d-5b */}
                        <Badge variant="outline" className={cn("whitespace-nowrap", movementBadgeClass(speed))}>{speed}</Badge>
                        <div className="text-[10px] text-muted-foreground mt-1">{sold30}/30d</div>
                        </>}
                      </TableCell>
                      <TableCell className="px-3 py-3.5 text-right text-xs tabular-nums">{p.costPrice != null ? NGN(p.costPrice) : <span className="text-muted-foreground">—</span>}</TableCell>
                      <TableCell className="px-3 py-3.5 text-right font-medium tabular-nums">
                        {NGN(p.sellingPrice)}
                        {p.sharedPrice !== undefined && ( /* STEP 37d-5b: this branch's own price */
                          <div className="truncate text-[10px] font-normal text-primary" title={`${stockBranch?.name}'s own price. Other branches: ${NGN(p.sharedPrice)} unless they have their own`}>branch price</div>
                        )}
                      </TableCell>
                      <TableCell className="px-3 py-3.5 text-xs truncate" title={p.supplier}>{p.supplier || <span className="text-muted-foreground/50">—</span>}</TableCell>
                      {canEdit && ( /* STEP 34d: Restore, Receive stock, Edit, Delete */
                      <TableCell className="px-3 py-3.5 text-right">
                        <div className="flex justify-end gap-1">
                          {p.active === false ? (
                            <Button
                              size="sm"
                              variant="outline"
                              title="Restore to Inventory"
                              onClick={() => { store.restoreProduct(p.id); toast.success("Product restored"); }}
                            >Restore</Button>
                          ) : notHere ? ( /* STEP 37d-5b: add to this branch's list, or receive (that adds it too) */
                            <>
                              <Button size="icon" variant="ghost" title={`Add to ${stockBranch?.name}'s list`} disabled={listBusy} onClick={() => { void changeList([p.id], [], p.name); }}><ListPlus className="h-4 w-4 text-primary" /></Button>
                              <Button size="icon" variant="ghost" title={`Receive stock into ${stockBranch?.name}`} onClick={() => { setReceiveFor(p); setReceiveQty(p.reorderQuantity || 0); }}><PackagePlus className="h-4 w-4" /></Button>
                              <Button size="icon" variant="ghost" title="Edit" onClick={() => openEdit(p)}><Pencil className="h-4 w-4" /></Button>
                            </>
                          ) : (
                            <>
                              <Button size="icon" variant="ghost" title={stockLocked ? "Choose a branch at the top to receive stock" : "Receive stock"} disabled={stockLocked /* STEP 37d-2 */} onClick={() => { setReceiveFor(p); setReceiveQty(p.reorderQuantity || 0); }}><PackagePlus className="h-4 w-4" /></Button>
                              <Button size="icon" variant="ghost" title="Edit" onClick={() => openEdit(p)}><Pencil className="h-4 w-4" /></Button>
                              <Button size="icon" variant="ghost" title={listMode ? "Take off this branch's list, or delete" : "Delete"} onClick={() => setConfirmDelete(p)}><Trash2 className="h-4 w-4 text-destructive" /></Button>
                            </>
                          )}
                        </div>
                      </TableCell>
                      )}
                    </TableRow>
                  );
                })}
              </TableBody>
          </Table>
        </CardContent>
        {list.length > 0 && (
          <div className="flex shrink-0 items-center justify-between gap-2 border-t px-4 py-2 text-xs">
            <span className="text-muted-foreground">
              {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, list.length)} of {list.length}
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                size="icon"
                variant="outline"
                className="h-7 w-7"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                title="Previous page"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </Button>
              <span className="px-1 text-muted-foreground whitespace-nowrap">Page {safePage} of {totalPages}</span>
              <Button
                size="icon"
                variant="outline"
                className="h-7 w-7"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                title="Next page"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* Add / Edit Product Dialog */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{editing ? "Edit Product" : newBatchOf ? `Add new batch — ${newBatchOf.name}` : "Add Product"}</DialogTitle></DialogHeader>
          {/* STEP 37d-2b */}
          {!editing && newBatchOf && (
            <p className="-mt-2 mb-2 rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-xs text-muted-foreground">
              The drug's details are copied from the existing entry (batch {newBatchOf.batch || "—"}, expiry {hasExpiry(newBatchOf) ? format(new Date(newBatchOf.expiry), "dd MMM yyyy") : "none"}).
              Enter the <span className="font-medium text-foreground">new batch number, expiry date and quantity received</span>, and check the prices.
              {newBatchOf.sharedPrice !== undefined && stockBranch && ( /* STEP 37d-5b */
                <> In {stockBranch.name} the existing entry sells at its own price ({NGN(newBatchOf.sellingPrice)}). The new batch starts at the selling price below; {user?.memberRole === "Owner" ? <>to give it {stockBranch.name}'s price too, use Edit after adding it.</> : "the Owner can give it this branch's price."}</>
              )}
            </p>
          )}

          <div className="mb-3 flex items-center gap-2 rounded-lg border bg-muted/20 p-1">
            <button
              type="button"
              onClick={() => setItemType("pharmaceutical")}
              className={cn(
                "flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-sm font-medium transition-colors",
                (draft.itemType ?? "pharmaceutical") === "pharmaceutical"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Pill className="h-3.5 w-3.5" /> Pharmaceutical
            </button>
            <button
              type="button"
              onClick={() => setItemType("non_pharmaceutical")}
              className={cn(
                "flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-sm font-medium transition-colors",
                draft.itemType === "non_pharmaceutical"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <ShoppingBasket className="h-3.5 w-3.5" /> Non-Pharmaceutical
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="relative">
              <Label>Product name *</Label>
              <Input
                value={draft.name}
                onChange={(e) => onProductNameChange(e.target.value)}
                onFocus={() => { if (nemlResults.length > 0) setNemlOpen(true); }}
                onBlur={() => setTimeout(() => setNemlOpen(false), 150)}
                autoComplete="off"
                placeholder={draft.itemType === "non_pharmaceutical" ? "e.g. Cotton wool" : "Start typing to search NEML..."}
              />
              {draft.itemType !== "non_pharmaceutical" && nemlOpen && nemlResults.length > 0 && (
                <div className="absolute z-20 mt-1 w-full rounded-md border bg-popover shadow-lg max-h-60 overflow-y-auto">
                  {nemlResults.map((drug) => (
                    <button
                      key={drug.id}
                      type="button"
                      onMouseDown={(e) => { e.preventDefault(); selectNemlDrug(drug); }}
                      className="flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left text-sm hover:bg-muted transition-colors border-b last:border-b-0"
                    >
                      {/* STEP 25d: list tag, so the same medicine from two lists can be told apart */}
                      <span className="flex w-full items-center justify-between gap-2">
                        <span className="font-medium">{drug.name}</span>
                        <span
                          className={cn(
                            "shrink-0 rounded border px-1.5 py-0 text-[10px] font-medium",
                            drug.source_list === "neml_8"
                              ? "border-primary/40 bg-primary/10 text-primary"
                              : "border-muted-foreground/40 bg-muted text-muted-foreground"
                          )}
                          title={drug.source_list === "neml_8"
                            ? "Nigeria Essential Medicines List, 8th Edition"
                            : "List of products a Patent and Proprietary Medicine Vendor may stock"}
                        >
                          {nemlSourceLabel(drug.source_list)}
                        </span>
                      </span>
                      {drug.forms_and_strengths && (
                        <span className="text-[11px] text-muted-foreground line-clamp-1">{drug.forms_and_strengths}</span>
                      )}
                      {drug.requires_trained_personnel && (
                        <span className="flex items-center gap-1 text-[10px] text-amber-600 dark:text-amber-500">
                          <GraduationCap className="h-3 w-3" /> Trained personnel item
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
              {selectedNeml && (
                <p className="mt-1 flex items-center gap-1 text-[11px] text-success">
                  <Pill className="h-3 w-3" /> Matched to {nemlSourceLabel(selectedNeml.source_list)} {/* STEP 25d */}
                </p>
              )}
              {selectedNeml?.requires_trained_personnel && (
                <p className="mt-1 flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-500">
                  <GraduationCap className="h-3 w-3" /> {selectedNeml.notes || "For use by appropriately trained health personnel"}
                </p>
              )}
            </div>
            <Field label="Generic name" v={draft.generic} on={(v) => setDraft({ ...draft, generic: v })} />
            <Field label="NAFDAC Registration No." v={draft.nafdac} on={(v) => setDraft({ ...draft, nafdac: v })} />
            <Field label="Batch / Lot No." v={draft.batch} on={(v) => setDraft({ ...draft, batch: v })} />

            <div>
              <Label>Expiry date *</Label>
              <div className="flex gap-2">
                <Input
                  type="date"
                  value={draft.expiry}
                  onChange={(e) => setDraft({ ...draft, expiry: e.target.value })}
                  className="flex-1"
                />
                <Button
                  type="button"
                  size="icon"
                  variant="outline"
                  title="Scan expiry date with camera"
                  onClick={() => setExpiryScanOpen(true)}
                  className="shrink-0"
                >
                  <Camera className="h-4 w-4" />
                </Button>
              </div>
              {draft.expiry && (
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  {daysUntil(draft.expiry) < 0
                    ? `Expired ${-daysUntil(draft.expiry)}d ago`
                    : `${daysUntil(draft.expiry)} days remaining`}
                </p>
              )}
            </div>

            <Field label="Last restocked" type="date" v={draft.lastRestocked || ""} on={(v) => setDraft({ ...draft, lastRestocked: v })} locked={stockLocked} />
            <div>
              <Label>Therapeutic Category</Label>
              <Select
                value={customCatMode ? "Others" : draft.category /* STEP 25d */}
                onValueChange={(v) => {
                  if (v === "Others") { setDraft({ ...draft, category: "" }); setNewCat(""); }
                  else setDraft({ ...draft, category: v, controlled: v === "Controlled Substances" ? true : draft.controlled });
                }}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{formCategories.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
              </Select>
              {customCatMode && ( /* STEP 25d */
                <div className="mt-2 flex gap-2">
                  <Input placeholder="Enter custom category" value={newCat || draft.category} onChange={(e) => { setNewCat(e.target.value); setDraft({ ...draft, category: e.target.value }); }} />
                  <Button type="button" size="sm" variant="outline" onClick={() => {
                    const v = (newCat || draft.category).trim();
                    if (!v) return;
                    if (!customCats.includes(v) && !DEFAULT_CATEGORIES.includes(v)) {
                      const next = [...customCats, v]; setCustomCats(next); saveCustom(CAT_KEY, next);
                    }
                    setDraft({ ...draft, category: v }); setNewCat("");
                    toast.success("Category saved");
                  }}>Save</Button>
                </div>
              )}
            </div>
            <div className="col-span-2 flex items-center justify-between rounded-lg border border-destructive/30 bg-destructive/5 p-3">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                <div>
                  <Label className="cursor-pointer" htmlFor="controlled-toggle">Controlled Drug (Poisons Register)</Label>
                  <p className="text-[11px] text-muted-foreground">
                    Tracks this product in the Poisons / Controlled Register and requires a dispensing form (patient, prescriber, Rx ref) at POS checkout.
                  </p>
                </div>
              </div>
              <Switch
                id="controlled-toggle"
                checked={!!draft.controlled}
                onCheckedChange={(v) => setDraft({ ...draft, controlled: v })}
              />
            </div>
            <div>
              <Label>Pack Size / Unit</Label>
              <Select
                value={PACK_SIZES.includes(draft.packSize) ? draft.packSize : "Others"}
                onValueChange={(v) => {
                  if (v === "Others") { setDraft({ ...draft, packSize: "" }); setNewPack(""); }
                  else setDraft({ ...draft, packSize: v });
                }}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{PACK_SIZES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
              </Select>
              {(!PACK_SIZES.includes(draft.packSize) || draft.packSize === "") && (
                <div className="mt-2 flex gap-2">
                  <Input placeholder="Enter custom pack size" value={newPack || draft.packSize} onChange={(e) => { setNewPack(e.target.value); setDraft({ ...draft, packSize: e.target.value }); }} />
                  <Button type="button" size="sm" variant="outline" onClick={() => {
                    const v = (newPack || draft.packSize).trim();
                    if (!v) return;
                    if (!customPacks.includes(v) && !DEFAULT_PACK_SIZES.includes(v)) {
                      const next = [...customPacks, v]; setCustomPacks(next); saveCustom(PACK_KEY, next);
                    }
                    setDraft({ ...draft, packSize: v }); setNewPack("");
                    toast.success("Pack size saved");
                  }}>Save</Button>
                </div>
              )}
            </div>
            {/* STEP 37d-2: these figures are the chosen branch's (locked with "All branches") */}
            {branch.multi && (
              <p className="col-span-2 flex items-start gap-1.5 rounded-md border bg-muted/30 px-2 py-1.5 text-[11px] text-muted-foreground">
                <Building2 className="mt-px h-3.5 w-3.5 shrink-0" />
                {/* STEP 37d-5b (phone check): one piece of text, so it wraps as a sentence */}
                <span>{stockLocked
                  ? (editing ? "Stock, reorder levels, shelf location and last restocked are per branch: choose a branch at the top to change them. Other details apply to every branch."
                             : "With \"All branches\" the product is added with no stock. Choose a branch at the top to add it with stock there.")
                  : <>Stock, reorder levels, shelf location and last restocked below are for <span className="font-medium text-foreground">{stockBranch?.name}</span>. Other details, including the selling price, apply to every branch{canPrice && editing ? <>; {stockBranch?.name} can have its own price (below the selling price)</> : null}.{/* STEP 37d-5b */}</>}</span>
              </p>
            )}
            <Field label="Quantity in stock" type="number" v={String(stockLocked && !editing ? 0 : draft.quantity)} on={(v) => setDraft({ ...draft, quantity: +v })} locked={stockLocked} />
            <Field label="Reorder Level" type="number" v={String(draft.reorderLevel)} on={(v) => setDraft({ ...draft, reorderLevel: +v })} locked={stockLocked && !!editing} />
            <Field label="Reorder Quantity" type="number" v={String(draft.reorderQuantity)} on={(v) => setDraft({ ...draft, reorderQuantity: +v })} locked={stockLocked && !!editing} />
            <Field label="Cost price (₦)" type="number" v={draft.costPrice != null ? String(draft.costPrice) : ""} on={(v) => setDraft({ ...draft, costPrice: +v })} disabled={draft.costPrice == null} />
            <Field label="Selling price (₦)" type="number" v={String(draft.sellingPrice)} on={(v) => setDraft({ ...draft, sellingPrice: +v })} />
            {/* STEP 37d-5b: this branch's own price (the Owner, not the Main branch). Empty = the selling price. */}
            {editing && canPrice && stockBranch && (
              <div>
                <Label>Price in {stockBranch.name} (₦)</Label>
                <Input type="number" min={0} value={branchPriceText} placeholder={`Same: ${NGN(Number(draft.sellingPrice) || 0)}`}
                  onChange={(e) => setBranchPriceText(e.target.value)} />
                <p className="mt-0.5 text-[11px] text-muted-foreground">Only {stockBranch.name} sells at this price. Leave empty to use the selling price.</p>
              </div>
            )}
            {editing && !canPrice && listMode && stockBranch && branchPriceWas !== null && (
              <p className="col-span-2 rounded-md border bg-muted/30 px-2 py-1.5 text-[11px] text-muted-foreground">
                {stockBranch.name} sells this at <span className="font-medium text-foreground">{NGN(branchPriceWas)}</span>, its own price set by the Owner.
              </p>
            )}
            <div>
              <Label>Supplier</Label>
              <Select value={draft.supplierId || ""} onValueChange={(v) => setDraft({ ...draft, supplierId: v })}>
                <SelectTrigger><SelectValue placeholder={draft.supplier || "Select supplier"} /></SelectTrigger>
                <SelectContent>
                  {suppliers.length === 0 && <div className="px-2 py-1 text-xs text-muted-foreground">Add suppliers first</div>}
                  {suppliers.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label>Barcode (optional)</Label>
              <div className="flex gap-2">
                <Input
                  value={draft.barcode || ""}
                  onChange={(e) => setDraft({ ...draft, barcode: e.target.value })}
                  placeholder="Scan or type barcode"
                  className="flex-1"
                />
                <Button
                  type="button"
                  size="icon"
                  variant="outline"
                  title="Scan barcode with camera"
                  onClick={() => setBarcodeScanOpen(true)}
                  className="shrink-0"
                >
                  <ScanLine className="h-4 w-4" />
                </Button>
              </div>
            </div>

            <div className="col-span-2">
              <Label className="flex items-center gap-1.5"><MapPin className="h-3.5 w-3.5 text-muted-foreground" /> Shelf Location (optional)</Label>
              <div className="mt-1 grid grid-cols-3 gap-2">
                <Input
                  placeholder="Aisle (e.g. A3)"
                  disabled={stockLocked && !!editing /* STEP 37d-2 */}
                  value={draft.shelfAisle || ""}
                  onChange={(e) => setDraft({ ...draft, shelfAisle: e.target.value })}
                />
                <Input
                  placeholder="Shelf (e.g. S2)"
                  disabled={stockLocked && !!editing /* STEP 37d-2 */}
                  value={draft.shelfShelf || ""}
                  onChange={(e) => setDraft({ ...draft, shelfShelf: e.target.value })}
                />
                <Input
                  placeholder="Bin (e.g. B1)"
                  disabled={stockLocked && !!editing /* STEP 37d-2 */}
                  value={draft.shelfBin || ""}
                  onChange={(e) => setDraft({ ...draft, shelfBin: e.target.value })}
                />
              </div>
            </div>

            {/* STEP 16b (Nov 2026): NAFDAC's disposal inventory (ENF-GDL-001-00)
                asks for the manufacturer's name and address and the country of
                source (if imported).
                STEP 18: manufacturer required for NEW products; older products
                without one show a warning but can still be saved. Country stays
                optional (only needed if imported). Placeholders shortened so
                they are not cut off. */}
            <div className="col-span-2">
              {/* STEP 18b: two separate labels, so "(optional)" clearly
                  belongs only to Country of source. */}
              <div className="grid grid-cols-3 gap-2">
                {/* STEP 18c: the asterisk shows when adding AND editing, so it is
                    always clear the field matters. Only NEW products are blocked
                    without it; an old product with none shows "missing". */}
                <Label className="col-span-2">
                  Manufacturer <span className="text-destructive">*</span>{" "}
                  {!editing ? (
                    <span className="text-destructive">required</span>
                  ) : !(draft.manufacturer || "").trim() ? (
                    <span className="text-warning">missing — please add</span>
                  ) : null}
                </Label>
                <Label>
                  Country of source <span className="font-normal text-muted-foreground">(optional)</span>
                </Label>
              </div>
              <div className="mt-1 grid grid-cols-3 gap-2">
                <Input
                  className={cn("col-span-2", !editing && !(draft.manufacturer || "").trim() && "border-destructive/60")}
                  placeholder="Name and address, e.g. Emzor, Lagos"
                  value={draft.manufacturer || ""}
                  onChange={(e) => setDraft({ ...draft, manufacturer: e.target.value })}
                />
                <Input
                  placeholder="Country (if imported)"
                  value={draft.countryOfSource || ""}
                  onChange={(e) => setDraft({ ...draft, countryOfSource: e.target.value })}
                />
              </div>
              {editing && !(draft.manufacturer || "").trim() ? (
                <p className="mt-1 text-[11px] text-warning">
                  No manufacturer recorded. You can still save, but NAFDAC's disposal inventory asks for it — please add it from the pack.
                </p>
              ) : (
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Printed on the pack. Needed for the NAFDAC disposal inventory if this product ever expires.
                </p>
              )}
            </div>

            <div className="col-span-2">
              <Label>Description</Label>
              <Textarea rows={2} value={draft.description || ""} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            {/* STEP 18b: a new product cannot be added without a manufacturer —
                the button stays disabled (save() also refuses, as a backstop). */}
            <Button
              onClick={save}
              disabled={saving || (!editing && !(draft.manufacturer || "").trim()) /* STEP 37d-2: + saving */}
              title={!editing && !(draft.manufacturer || "").trim() ? "Enter the manufacturer first" : undefined}
            >
              {saving ? "Saving…" : editing ? "Save changes" : "Add product"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* STEP 37d-2b: what the CSV import will do, before anything is saved */}
      <Dialog open={!!importPlan} onOpenChange={(o) => { if (!o && !importing) setImportPlan(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>Import {importPlan?.fileName}</DialogTitle></DialogHeader>
          {importPlan && (importPlan.problems.length > 0 ? (
            <div className="space-y-2 text-sm">
              <p className="font-medium text-destructive">{importPlan.problems.length} problem{importPlan.problems.length === 1 ? "" : "s"} in the file. Nothing is imported until the file is fixed.</p>
              <ul className="max-h-60 list-disc space-y-0.5 overflow-y-auto rounded-md border bg-muted/30 py-2 pl-6 pr-2 text-xs">
                {importPlan.problems.slice(0, 30).map((p, i) => <li key={i}>{p}</li>)}
                {importPlan.problems.length > 30 && <li>… and {importPlan.problems.length - 30} more</li>}
              </ul>
              <p className="text-xs text-muted-foreground">Row numbers are as in Excel or Google Sheets (row 1 = the headings). Fix the file, save it as CSV and import it again.</p>
            </div>
          ) : (
            <div className="space-y-2 text-sm">
              {importPlan.branchName && <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Building2 className="h-3.5 w-3.5" />Into <span className="font-medium text-foreground">{importPlan.branchName}</span></p>}
              <ul className="list-disc space-y-0.5 pl-5">
                {importPlan.toCreate.length > 0 && <li>{importPlan.toCreate.length} new entr{importPlan.toCreate.length === 1 ? "y" : "ies"}{importPlan.newBatchCount > 0 ? ` (${importPlan.newBatchCount} of them new batches of drugs already in the list)` : ""}</li>}
                {importPlan.restock.length > 0 && <li>{importPlan.restock.length} existing batch{importPlan.restock.length === 1 ? "" : "es"} restocked (+{importPlan.restockedQty} units added to their stock)</li>}
                {importPlan.mergedRows > 0 && <li>{importPlan.mergedRows} row{importPlan.mergedRows === 1 ? " repeats" : "s repeat"} a batch already in the file: the quantities are added together</li>}
                {importPlan.noCategory > 0 && <li className="text-warning">{importPlan.noCategory} row{importPlan.noCategory === 1 ? " has" : "s have"} no category: filed under Others</li>}
                {importPlan.expired > 0 && <li className="text-destructive">{importPlan.expired} batch{importPlan.expired === 1 ? " has" : "es have"} already expired: they cannot be sold and will show in expiry alerts</li>}
              </ul>
              <div className="rounded-md border bg-muted/30 p-2 text-xs">
                <p className="mb-1 text-muted-foreground">Check that the dates were read correctly (day first: 01/09/2027 = 1 September 2027):</p>
                {importPlan.sample.map((r, i) => (
                  <div key={i} className="flex flex-wrap gap-x-3">
                    <span className="font-medium">{r.name}</span>
                    <span>Batch {r.batch || "—"}</span>
                    <span>Expiry {r.expiry ? format(new Date(r.expiry), "dd MMM yyyy") : "—"}</span>
                    <span>Qty {r.quantity}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
          <DialogFooter>
            <Button variant="outline" onClick={() => setImportPlan(null)} disabled={importing}>{importPlan && importPlan.problems.length > 0 ? "Close" : "Cancel"}</Button>
            {importPlan && importPlan.problems.length === 0 && (
              <Button onClick={() => { void runImport(); }} disabled={importing}>{importing ? "Importing…" : "Import"}</Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!receiveFor} onOpenChange={(o) => !o && setReceiveFor(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Receive stock — {receiveFor?.name}</DialogTitle></DialogHeader>
          <div className="space-y-2">
            {branch.multi && stockBranch && ( /* STEP 37d-2 */
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Building2 className="h-3.5 w-3.5" />Into <span className="font-medium text-foreground">{stockBranch.name}</span></p>
            )}
            {receiveFor?.carried === false && stockBranch && ( /* STEP 37d-5b */
              <p className="text-xs text-muted-foreground">Not in {stockBranch.name}'s list yet: receiving adds it.</p>
            )}
            {/* STEP 37d-2b: Receive stock adds to THIS batch only */}
            <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs">
              <div>Batch <span className="font-medium">{receiveFor?.batch || "—"}</span> · Expiry <span className="font-medium">{receiveFor && hasExpiry(receiveFor) ? format(new Date(receiveFor.expiry), "dd MMM yyyy") : "none"}</span></div>
              <div className="mt-0.5 text-muted-foreground">Only for more packs of this same batch and expiry.</div>
            </div>
            <Label>Quantity received</Label>
            <Input type="number" min={1} value={receiveQty} onChange={(e) => setReceiveQty(Math.floor(+e.target.value) || 0)} />
            <div className="text-xs text-muted-foreground">Current: {receiveFor?.quantity} · New total: {(receiveFor?.quantity || 0) + receiveQty}</div>
          </div>
          {/* STEP 37d-2b: a different batch or expiry becomes its own entry */}
          <Button variant="link" size="sm" className="h-auto justify-start px-0 text-xs" disabled={receiving}
            onClick={() => { if (receiveFor) openNewBatch(receiveFor); }}>
            New batch or a different expiry? Add it as a new batch →
          </Button>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReceiveFor(null)} disabled={receiving}>Cancel</Button>
            {/* STEP 37d-2: waits for the database; the amount is ADDED to that branch's stock */}
            <Button disabled={receiving || receiveQty <= 0} onClick={async () => {
              if (!receiveFor || receiveQty <= 0 || receiving) return;
              setReceiving(true);
              const r = await store.receiveStock(receiveFor.id, receiveQty, stockBranch?.id);
              setReceiving(false);
              if (!r.ok) { toast.error(`Stock not received: ${r.error}`, { duration: 10000 }); return; }
              toast.success(branch.multi && stockBranch ? `Stock received in ${stockBranch.name}` : "Stock received");
              setReceiveFor(null);
            }}>{receiving ? "Saving…" : "Confirm"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!confirmDelete} onOpenChange={(o) => !o && !deletingId && setConfirmDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{listMode ? `Take off ${stockBranch?.name}'s list, or delete?` : "Delete this product?"}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                {/* STEP 37d-5b: with several branches, usually only this branch should stop carrying it */}
                {listMode && confirmDelete && (
                  <p className="rounded-md border bg-muted/30 px-2 py-1.5 text-xs">
                    {confirmDelete.quantity === 0
                      ? <><span className="font-medium text-foreground">Take off {stockBranch?.name}'s list</span> stops showing it here only. Other branches and the pharmacy's list keep it, and receiving it here again adds it back.</>
                      : <>To take it off {stockBranch?.name}'s list only, its stock here must be 0 first ({confirmDelete.quantity} left).</>}
                  </p>
                )}
                <p>
                  Delete <span className="font-semibold">{confirmDelete?.name}</span> (Batch {confirmDelete?.batch || "—" /* STEP 31g */}){listMode ? " from every branch" : ""}?
                  {" "}If it has no sales or dispense history it's removed permanently. If it does, it's archived instead —
                  hidden from Inventory but kept for your records, since sales and Poisons Register entries can't
                  reference a deleted product.
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={!!deletingId || listBusy}>Cancel</AlertDialogCancel>

            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={!!deletingId}
              onClick={async () => {
                if (!confirmDelete) return;
                const target = confirmDelete;
                setDeletingId(target.id);
                const result = await store.deleteProduct(target.id);
                setDeletingId(null);
                if (!result.ok) {
                  toast.error(`Could not delete "${target.name}": ${result.error}`);
                  return;
                }
                if (result.outcome === "archived") {
                  toast.success(`"${target.name}" archived — it has sales history so it's hidden from Inventory but preserved for your records`);
                } else {
                  toast.success("Product deleted");
                }
                setConfirmDelete(null);
              }}
            >{deletingId ? "Deleting..." : listMode ? "Delete everywhere" : "Delete"}</AlertDialogAction>
            {listMode && confirmDelete && confirmDelete.quantity === 0 && ( /* STEP 37d-5b: the usual choice in a branch, so the main button */
              <Button disabled={!!deletingId || listBusy}
                onClick={async () => { const t = confirmDelete; if (await changeList([], [t.id], t.name)) setConfirmDelete(null); }}>
                <ListMinus className="mr-2 h-4 w-4" />{listBusy ? "Saving…" : `Take off ${stockBranch?.name}'s list`}
              </Button>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* STEP 37d-5b: adding many products to a branch's list, or taking many off it */}
      <AlertDialog open={!!bulk} onOpenChange={(o) => !o && !listBusy && setBulk(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{bulk?.kind === "add" ? `Add ${bulk.ids.length} product${bulk.ids.length === 1 ? "" : "s"} to ${stockBranch?.name}'s list?` : `Take ${bulk?.ids.length} product${bulk?.ids.length === 1 ? "" : "s"} off ${stockBranch?.name}'s list?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {bulk?.kind === "add"
                ? `They are added with no stock, so they show as out of stock until you receive them. Every product in the list shown is added (all pages), so narrow it with the search or the filters first if you want fewer.`
                : `They have no stock in ${stockBranch?.name}. They stay in the pharmacy's list and in other branches, and receiving one here again adds it back.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={listBusy}>Cancel</AlertDialogCancel>
            <Button disabled={listBusy} onClick={async () => {
              const b = bulk; if (!b) return;
              if (await changeList(b.kind === "add" ? b.ids : [], b.kind === "remove" ? b.ids : [])) setBulk(null);
            }}>{listBusy ? "Saving…" : bulk?.kind === "add" ? "Add to the list" : "Take off the list"}</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!dupWarn} onOpenChange={(o) => !o && setDupWarn(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2"><AlertTriangle className="h-5 w-5 text-warning" />Possible duplicate product</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>A product named <span className="font-semibold">{draft.name}</span> already exists:</p>
                <div className="rounded-md border bg-muted/40 p-2 text-xs space-y-1">
                  {dupWarn?.map((p) => (
                    <div key={p.id} className="flex flex-wrap gap-x-3">
                      <span>Batch: <span className="font-medium">{p.batch || "—"}</span></span>
                      <span>Expiry: <span className="font-medium">{p.expiry || "—"}</span></span>
                      <span>Stock: <span className="font-medium">{p.carried === false ? "—" : p.quantity}</span></span>
                      {p.carried === false && <span className="font-medium">not in {stockBranch?.name}'s list</span>/* STEP 37d-5b */}
                      {/* STEP 37d-2b */}
                      {(draft.batch || "").trim() !== "" && (p.batch || "").trim().toLowerCase() === (draft.batch || "").trim().toLowerCase() && (
                        <span className="font-medium text-warning">same batch number</span>
                      )}
                    </div>
                  ))}
                </div>
                {/* STEP 37d-2b: which way to go depends on the batch and expiry */}
                <p className="text-xs"><span className="font-medium">Same batch and expiry?</span> Go back and use <span className="font-medium">Receive stock</span> on that entry{dupWarn?.some((p) => p.carried === false) ? <> (press <span className="font-medium">All products</span> to see it: receiving adds it to {stockBranch?.name}'s list)</> : null}.{/* STEP 37d-5b */}</p>
                <p className="text-xs"><span className="font-medium">A new batch or a different expiry?</span> Choose <span className="font-medium">Add anyway</span>: it becomes its own entry with its own expiry, so expiry alerts stay right.</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Go back</AlertDialogCancel>
            <AlertDialogAction onClick={() => { void performSave(); }}>Add anyway</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* STEP 37d-2c: Scan to receive — a scanner types into the box and presses Enter */}
      <Dialog open={scanReceiveOpen} onOpenChange={(o) => { setScanReceiveOpen(o); if (!o) setScanText(""); }}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Scan to receive</DialogTitle></DialogHeader>
          <div className="space-y-3">
            {branch.multi && stockBranch && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Building2 className="h-3.5 w-3.5" />Into <span className="font-medium text-foreground">{stockBranch.name}</span></p>
            )}
            <div>
              <Label>Scan the pack with your barcode scanner</Label>
              <Input autoFocus value={scanText} placeholder="The code appears here…" autoComplete="off"
                onChange={(e) => setScanText(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && scanText.trim()) { e.preventDefault(); handleScanReceive(scanText); } }} />
              <p className="mt-1 text-[11px] text-muted-foreground">The square code (GS1 DataMatrix) fills the batch and expiry too. A stripe barcode finds the drug only.</p>
            </div>
            <Button variant="outline" className="w-full" onClick={() => { setScanReceiveOpen(false); setScanReceiveCamera(true); }}>
              <ScanLine className="mr-2 h-4 w-4" />Use the phone camera
            </Button>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setScanReceiveOpen(false)}>Cancel</Button>
            <Button disabled={!scanText.trim()} onClick={() => handleScanReceive(scanText)}>Find</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <BarcodeScanner
        open={scanReceiveCamera}
        onOpenChange={setScanReceiveCamera}
        onScanned={handleScanReceive}
        title="Scan to receive"
      />

      <BarcodeScanner
        open={barcodeScanOpen}
        onOpenChange={setBarcodeScanOpen}
        onScanned={onBarcodeScanned}
        title="Scan Product Barcode"
      />

      <BarcodeScanner
        open={barcodeSearchOpen}
        onOpenChange={setBarcodeSearchOpen}
        onScanned={onBarcodeSearch}
        title="Scan to Search Inventory"
      />

      <ExpiryScanner
        open={expiryScanOpen}
        onOpenChange={setExpiryScanOpen}
        onConfirm={onExpiryScanConfirmed}
      />
    </div>
  );
}

// STEP 37d-2: locked = shown but not editable here (a branch figure while "All
// branches" is chosen); disabled = hidden from this person (e.g. cost price)
function Field({ label, v, on, type = "text", disabled, locked }: { label: string; v: string; on: (v: string) => void; type?: string; disabled?: boolean; locked?: boolean }) {
  return (
    <div>
      <Label>{label}</Label>
      <Input type={type} value={v} onChange={(e) => on(e.target.value)} disabled={disabled || locked}
        className={disabled ? "opacity-40 cursor-not-allowed" : locked ? "cursor-not-allowed" : ""} placeholder={disabled ? "Hidden" : ""}
        title={locked ? "Choose a branch at the top to change this" : undefined} />
    </div>
  );
}
