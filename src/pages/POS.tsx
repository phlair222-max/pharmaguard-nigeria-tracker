import { useEffect, useMemo, useRef, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Search, Plus, Minus, Trash2, ShoppingCart, Printer, Zap, ShieldAlert, ScanLine, Building2 } from "lucide-react"; // STEP 37d-2: + Building2
import { store, useStore, SaleItem, useBranch, useBranchProducts } from "@/lib/store"; // STEP 37d-2: + useBranch, useBranchProducts
import { NGN, expiryStatus } from "@/lib/format";
import { parseScan, sameBarcode, sameBatch } from "@/lib/gs1"; // STEP 37d-2c
import { toast } from "sonner";
import { format } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { KeyRound } from "lucide-react";
import { BarcodeScanner } from "@/components/BarcodeScanner";

type CartLine = SaleItem & { stock: number; cost: number };

const LAST_RECEIPT_KEY = "pharmaguard_last_receipt";

// STEP 37d-2: every value typed by people (names, addresses, items, customer)
// is escaped before it goes into the receipt, so it is always shown as text.
const esc = (v: unknown) =>
  String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

// ── Build receipt HTML string (used by both auto-print and manual reprint) ────
// STEP 37d-2: a sale in a branch prints that branch's name, address, phone and
// premises licence (saved with the receipt; older receipts print the pharmacy's).
function buildReceiptHtml(sale: any, settings: any): string {
  const logoHtml = settings.logo
    ? `<div style="margin-bottom:4px"><img src="${esc(settings.logo)}" style="height:50px;width:50px;object-fit:contain"/></div>`
    : "";
  const address = sale.branchAddress ?? settings.address;
  const phone = sale.branchPhone ?? settings.phone;
  const licence = sale.branchLicense ?? settings.premiseLicense;

  const itemRows = (sale.items as SaleItem[]).map((it: SaleItem) =>
    `<tr>
      <td style="padding-bottom:2px;padding-right:4px">${esc(it.name)}</td>
      <td style="text-align:center;padding-bottom:2px;padding-right:4px">${it.qty}</td>
      <td style="text-align:right;padding-bottom:2px">${(it.qty * it.price).toFixed(2)}</td>
    </tr>`
  ).join("");

  const subtotalLine = sale.vatEnabled
    ? `<div style="display:flex;justify-content:space-between"><span>Subtotal</span><span>${Number(sale.subtotal).toFixed(2)}</span></div>` : "";
  const vatLine = sale.vatEnabled
    ? `<div style="display:flex;justify-content:space-between"><span>VAT (${sale.vatRate}%)</span><span>${Number(sale.vatAmount).toFixed(2)}</span></div>` : "";
  const cashLines = sale.payment === "Cash"
    ? `<div style="display:flex;justify-content:space-between"><span>Tendered</span><span>${Number(sale.tendered).toFixed(2)}</span></div>
       <div style="display:flex;justify-content:space-between"><span>Change</span><span>${Number(sale.change).toFixed(2)}</span></div>` : "";
  const customerLine = sale.customer ? `<div>Customer: ${esc(sale.customer)}</div>` : "";
  const emailLine = settings.email ? `<div>${esc(settings.email)}</div>` : "";
  const licLine = licence ? `<div>Lic: ${esc(licence)}</div>` : "";
  const branchLine = sale.branchName ? `<div style="font-size:10px">${esc(sale.branchName)}</div>` : "";
  const dateStr = format(new Date(sale.createdAt), "dd MMM yyyy HH:mm");

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8"/>
<title>Receipt</title>
<style>
  * { margin:0;padding:0;box-sizing:border-box; }
  @page { size:80mm auto;margin:0; }
  body { font-family:'Courier New',Courier,monospace;font-size:11px;color:#000;background:#fff;width:80mm;padding:4mm; }
  table { width:100%;border-collapse:collapse;font-size:10px;margin-top:4px; }
  th { padding-bottom:2px; }
  th:first-child { text-align:left; }
  th:nth-child(2) { text-align:center; }
  th:last-child { text-align:right; }
</style>
</head>
<body>
  <div style="text-align:center;margin-bottom:6px">
    ${logoHtml}
    <div style="font-weight:700;font-size:13px;text-transform:uppercase">${esc(settings.name || "")}</div>
    ${branchLine}
    <div style="font-size:10px">${esc(address || "")}</div>
    <div style="font-size:10px">Tel: ${esc(phone || "")}</div>
    <div style="font-size:10px">${emailLine}${licLine}</div>
  </div>
  <div style="border-top:1px dashed #000;border-bottom:1px dashed #000;padding:4px 0;font-size:10px">
    <div>Receipt: ${sale.id.slice(0,8).toUpperCase()}</div>
    <div>Date: ${dateStr}</div>
    <div>Cashier: ${esc(sale.cashier)}</div>
    ${customerLine}
  </div>
  <table>
    <thead><tr><th style="text-align:left">Item</th><th style="text-align:center">Qty</th><th style="text-align:right">Amt</th></tr></thead>
    <tbody>${itemRows}</tbody>
  </table>
  <div style="border-top:1px dashed #000;margin-top:4px;padding-top:4px;font-size:11px">
    ${subtotalLine}${vatLine}
    <div style="display:flex;justify-content:space-between;font-weight:700;font-size:12px;margin-top:2px">
      <span>TOTAL (NGN)</span><span>${Number(sale.total).toFixed(2)}</span>
    </div>
    <div style="display:flex;justify-content:space-between;margin-top:2px">
      <span>Payment</span><span>${esc(sale.payment)}</span>
    </div>
    ${cashLines}
  </div>
  <div style="text-align:center;margin-top:8px;font-size:10px">
    Thank you for your patronage<br/>Goods sold are not returnable
  </div>
</body>
</html>`;
}

// ── Print using a hidden iframe — stays inside the SaaS, no popup ────────────
function printReceiptViaIframe(sale: any, settings: any) {
  const existing = document.getElementById("receipt-print-frame");
  if (existing) existing.remove();

  const iframe = document.createElement("iframe");
  iframe.id = "receipt-print-frame";
  iframe.style.cssText = "position:fixed;top:-9999px;left:-9999px;width:80mm;height:0;border:none;visibility:hidden;";
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc) { toast.error("Could not prepare receipt for printing"); return; }

  doc.open();
  doc.write(buildReceiptHtml(sale, settings));
  doc.close();

  setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch {
      toast.error("Print failed — please try again");
    }
    setTimeout(() => iframe.remove(), 2000);
  }, 300);
}

export default function POS() {
  // STEP 37d-2: a sale comes out of ONE branch's stock: the branch chosen at the
  // top of the screen. The products show that branch's stock.
  const products = useBranchProducts();
  const branch = useBranch();
  const sellBranch = branch.current;
  // STEP 37d-5b: with several branches the till shows only the products this
  // branch carries. A drug in the pharmacy's list that this branch does not
  // carry is named, so the cashier knows it must be received here first.
  const allProducts = useStore((s) => s.products);
  const notCarriedHere = (scan: ReturnType<typeof parseScan>) =>
    branch.multi && sellBranch ? allProducts.find((p) => sameBarcode(p.barcode, scan) && p.active !== false) : undefined;
  const notCarriedMsg = (name: string) => `${name} is not in ${sellBranch?.name ?? "this branch"}'s product list, so it cannot be sold here yet. Receive its stock for this branch in Inventory first.`;
  const user = useStore((s) => s.user);
  const settings = useStore((s) => s.settings);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "controlled" | "low">("all");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [payment, setPayment] = useState<"Cash" | "POS" | "Bank Transfer" | "Mobile Money">("Cash");
  const [customer, setCustomer] = useState("");
  const [tendered, setTendered] = useState(0);
  // FIX: guards against double-submitting a sale (e.g. impatient double-click
  // while the cloud write is in flight), which previously had no protection.
  const [submitting, setSubmitting] = useState(false);

  // ── Persist last receipt across page navigation ───────────────────────────
  // Initialise ref from localStorage so it survives unmount/remount
  const lastReceiptRef = useRef<any>(
    (() => {
      try {
        const saved = localStorage.getItem(LAST_RECEIPT_KEY);
        return saved ? JSON.parse(saved) : null;
      } catch { return null; }
    })()
  );
  // Initialise hasReceipt from localStorage so button is clickable on return
  const [hasReceipt, setHasReceipt] = useState<boolean>(
    () => {
      try { return !!localStorage.getItem(LAST_RECEIPT_KEY); } catch { return false; }
    }
  );

  const [quickMode, setQuickMode] = useState(false);
  const [controlledOpen, setControlledOpen] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);
  // STEP 20c: the one-sale authorization returned by the database when a
  // pharmacist's PIN is accepted (Cashier sales only). Sent with each
  // Poisons Register entry of that sale; cleared after the sale.
  const [authorizationId, setAuthorizationId] = useState<string | null>(null);
  const [barcodeScanOpen, setBarcodeScanOpen] = useState(false);

  // STEP 37d-2: a cart belongs to one branch's stock; switching branch empties it
  const branchKey = sellBranch?.id ?? "";
  const lastBranchRef = useRef(branchKey);
  useEffect(() => {
    if (lastBranchRef.current === branchKey) return;
    lastBranchRef.current = branchKey;
    setCart((c) => {
      if (c.length > 0) toast.info("Cart emptied: you switched branch. Add the items again from this branch's stock.");
      return [];
    });
    // STEP 37d-3b: a pharmacist's approval is for one branch: ask again in the new one
    setAuthorizationId(null); setPinOpen(false); setControlledOpen(false);
  }, [branchKey]);

  const results = useMemo(() => {
    const term = q.trim().toLowerCase();
    let list = products;
    if (filter === "controlled") list = list.filter((p) => p.controlled);
    else if (filter === "low") list = list.filter((p) => p.quantity <= p.reorderLevel);
    if (term) {
      // STEP 37d-2b: every typed word must appear (so "para 500" finds
      // "Paracetamol 500mg"), and the best matches come first: an exact barcode,
      // then names starting with the typed text, then a word of the name, then
      // the generic name, then anything else. Within each group: in stock and
      // not expired first, A to Z, and for one drug the batch expiring first —
      // so Enter adds the batch to sell first.
      const words = term.split(/\s+/).filter(Boolean);
      const scanned = parseScan(q); // STEP 37d-2c: a barcode or square code typed / scanned into the box
      const today = new Date().toISOString().slice(0, 10);
      const rank = (p: typeof list[number]) => {
        const name = p.name.toLowerCase(), gen = (p.generic || "").toLowerCase();
        if (p.barcode && sameBarcode(p.barcode, scanned)) return 0;
        if (name.startsWith(term)) return 1;
        if (name.split(/[^a-z0-9]+/).some((w) => w.startsWith(words[0]))) return 2;
        if (gen.startsWith(term) || gen.split(/[^a-z0-9]+/).some((w) => w.startsWith(words[0]))) return 3;
        return 4;
      };
      const sellable = (p: typeof list[number]) => p.quantity > 0 && !(p.expiry && p.expiry < today);
      list = list
        .filter((p) => {
          if (p.barcode && sameBarcode(p.barcode, scanned)) return true;
          const hay = `${p.name} ${p.generic || ""} ${p.nafdac || ""}`.toLowerCase();
          return words.every((w) => hay.includes(w));
        })
        .map((p) => ({ p, r: rank(p), s: sellable(p) ? 0 : 1 }))
        .sort((a, b) => a.r - b.r || a.s - b.s || a.p.name.localeCompare(b.p.name) || (a.p.expiry || "9999").localeCompare(b.p.expiry || "9999"))
        .map((x) => x.p);
    }
    return list;
  }, [q, products, filter]);

  // FIX (POS catalogue access): this used to hard-cap the unfiltered "All"
  // view to the first 60 products with no way to see the rest except
  // search/barcode — fine at ~65 products, not fine once inventory grew to
  // 1000+. Now every filtered view (All/Controlled/Low stock, searched or
  // not) is paginated instead of silently truncated, same Prev/Next pattern
  // as Inventory, so the full catalogue is reachable by paging through it
  // as well as by searching.
  const POS_PAGE_SIZE = 60;
  const [posPage, setPosPage] = useState(1);
  const posTotalPages = Math.max(1, Math.ceil(results.length / POS_PAGE_SIZE));
  const posSafePage = Math.min(posPage, posTotalPages);
  const pageResults = useMemo(
    () => results.slice((posSafePage - 1) * POS_PAGE_SIZE, posSafePage * POS_PAGE_SIZE),
    [results, posSafePage]
  );
  useEffect(() => { setPosPage(1); }, [q, filter]);

  const counts = useMemo(() => ({
    all: products.length,
    controlled: products.filter((p) => p.controlled).length,
    low: products.filter((p) => p.quantity <= p.reorderLevel).length,
  }), [products]);

  const add = (id: string) => {
    const p = products.find((x) => x.id === id);
    if (!p) return;
    if (p.quantity <= 0) { toast.error("Out of stock"); return; }
    // STEP 37d-2b: an expired batch is never sold (the product card was already
    // disabled; a barcode scan reached here without the check)
    if (p.expiry && expiryStatus(p.expiry) === "expired") { toast.error(`${p.name} (batch ${p.batch || "—"}) has expired and cannot be sold`); return; }
    setCart((c) => {
      const ex = c.find((l) => l.productId === id);
      if (ex) {
        if (ex.qty + 1 > p.quantity) { toast.error("Insufficient stock"); return c; }
        return c.map((l) => l.productId === id ? { ...l, qty: l.qty + 1 } : l);
      }
      return [...c, { productId: id, name: p.name, qty: 1, price: p.sellingPrice, stock: p.quantity, cost: p.costPrice ?? 0 }];
    });
    if (quickMode) setQ("");
  };

  // STEP 37d-2b: several batches of one drug share its barcode. A scan picks the
  // batch to sell first: in stock (beyond what is already in the cart), not
  // expired, the earliest expiry (first expiry, first out). With none left, a
  // match is still added so the person sees why (out of stock / expired).
  // STEP 37d-2c: the square GS1 code also says the pack's batch and expiry:
  // that exact batch is sold, and an expired pack is refused whatever the
  // entry says. Works the same from the camera and from a USB / Bluetooth scanner.
  const onBarcodeScanned = (barcode: string) => {
    const scan = parseScan(barcode);
    if (scan.expiry && scan.expiry < format(new Date(), "yyyy-MM-dd")) {
      toast.error(`This pack expired on ${format(new Date(scan.expiry), "dd MMM yyyy")} and cannot be sold.`, { duration: 10000 });
      return;
    }
    const matches = products.filter((p) => sameBarcode(p.barcode, scan) && p.active !== false);
    const inCart = (id: string) => cart.find((l) => l.productId === id)?.qty ?? 0;
    const fits = (p: typeof products[number]) => p.quantity > inCart(p.id) && !(p.expiry && expiryStatus(p.expiry) === "expired");
    if (scan.batch) { // the batch printed on the pack
      const ofBatch = matches.filter((p) => sameBatch(p.batch, scan));
      const pick = ofBatch.find(fits) ?? ofBatch[0];
      if (pick) {
        add(pick.id);
        if (fits(pick)) toast.success(`Added: ${pick.name} (batch ${pick.batch || "—"})`);
        return;
      }
    }
    const sellable = matches
      .filter(fits)
      .sort((a, b) => (a.expiry || "9999-12-31").localeCompare(b.expiry || "9999-12-31"));
    const exact = sellable[0] ?? matches.find((p) => p.quantity > 0) ?? matches[0] ?? products.find((p) => sameBarcode(p.barcode, scan));
    if (exact) {
      add(exact.id);
      if (fits(exact)) {
        toast.success(`Added: ${exact.name}${matches.length > 1 ? ` (batch ${exact.batch || "—"})` : ""}`);
        if (scan.batch) toast.warning(`The batch on the pack${scan.batchUncertain ? "" : ` (${scan.batch})`} is not in Inventory, so batch ${exact.batch || "—"} was added. Add the pack's batch in Inventory.`, { duration: 10000 });
      }
      return;
    }
    const elsewhere = notCarriedHere(scan); // STEP 37d-5b
    if (elsewhere) { toast.error(notCarriedMsg(elsewhere.name), { duration: 10000 }); return; }
    setQ(scan.code);
    toast.info(`Barcode ${scan.code} — no exact match, showing search results`);
  };

  const setQty = (id: string, qty: number) =>
    setCart((c) => c.map((l) => l.productId === id ? { ...l, qty: Math.max(1, Math.min(l.stock, qty)) } : l));
  const remove = (id: string) => setCart((c) => c.filter((l) => l.productId !== id));

  // ── Totals ────────────────────────────────────────────────────────────────
  const subtotal = cart.reduce((a, l) => a + l.qty * l.price, 0);
  const vatEnabled = settings.vatEnabled ?? false;
  const vatRate = settings.vatRate ?? 7.5;
  const vatAmount = vatEnabled ? subtotal * (vatRate / 100) : 0;
  const total = subtotal + vatAmount;
  const profit = cart.reduce((a, l) => a + l.qty * (l.price - l.cost), 0);
  const change = payment === "Cash" ? Math.max(0, tendered - total) : 0;

  const controlledInCart = cart.filter((l) => products.find((p) => p.id === l.productId)?.controlled);

  // FIX (root fix for "sales sometimes vanish"): this now AWAITS
  // store.recordSale() and checks whether the cloud write actually
  // succeeded before doing anything else. Previously it called
  // store.recordSale(...) without awaiting it, then immediately cleared
  // the cart, showed a success toast, and printed a receipt — regardless
  // of whether the sale ever reached Supabase. If the write failed
  // silently in the background, the cashier had already been told it
  // worked and the cart was already gone, with no way to know or retry.
  //
  // Now: on failure, the cart is left exactly as it was so nothing is
  // lost and the cashier can just press "Complete Sale" again once the
  // connection issue clears. A clear error toast (from store.ts) explains
  // what happened.
  const finalizeSale = async (controlledForms?: Record<string, {
    patientName: string; patientPhone: string; prescriber: string;
    prescriberRegNo: string; prescriptionRef: string;
  }>) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      const result = await store.recordSale({
        items: cart.map(({ productId, name, qty, price, cost }) => ({ productId, name, qty, price, cost })),
        total, profit, payment,
        cashier: user?.username || "user",
        customer: customer || undefined,
        branchId: sellBranch?.id ?? null, // STEP 37d-2
      });

      if (!result.ok) {
        // Sale failed to save — cart is left intact, nothing to clean up.
        setControlledOpen(false);
        return;
      }

      const sale = result.sale;

      if (controlledForms) {
        // COMPLIANCE FIX: previously fired store.recordControlledDispense(...)
        // without awaiting it or checking the result — the exact same class
        // of bug that used to cause sales to silently vanish. Now each call
        // is awaited. Since the sale itself has already been recorded at
        // this point and can't be un-sold, a genuine (non-network) failure
        // here can't roll back the sale — but the pharmacist must be told
        // plainly that THIS SPECIFIC Poisons Register entry did not save,
        // so they can record it manually rather than assume it's covered.
        const dispenseFailures: string[] = [];
        for (const l of controlledInCart) {
          const f = controlledForms[l.productId];
          if (!f) continue;
          const p = products.find((x) => x.id === l.productId);
          const dResult = await store.recordControlledDispense({
            // STEP 19c: link the register entry to the sale just saved.
            saleId: sale.id,
            productId: l.productId, productName: l.name, batch: p?.batch || "",
            quantity: l.qty, amount: l.qty * l.price,
            patientName: f.patientName, patientPhone: f.patientPhone,
            prescriber: f.prescriber, prescriberRegNo: f.prescriberRegNo,
            prescriptionRef: f.prescriptionRef,
            // STEP 20c: pharmacist authorization (Cashier sales; null otherwise)
            authorizationId,
            branchId: sale.branchId ?? null, // STEP 37d-2: the sale's branch
          });
          if (!dResult.ok) dispenseFailures.push(l.name);
        }
        if (dispenseFailures.length > 0) {
          toast.error(
            `Sale saved, but the Poisons Register entry for ${dispenseFailures.join(", ")} did NOT save. Go to Poisons Register → "Add missing register entry", pick this sale, and notify the Owner.`,
            { duration: 12000 }
          );
        }
      }

      const receiptSnapshot = {
        ...sale,
        customer,
        tendered,
        change,
        subtotal,
        vatAmount,
        vatRate,
        vatEnabled,
        // STEP 37d-2: with several branches, the receipt shows the branch's premises
        ...(branch.multi && sellBranch ? {
          branchName: sellBranch.name,
          branchAddress: sellBranch.address ?? "",
          branchPhone: sellBranch.phone ?? "",
          branchLicense: sellBranch.premiseLicense ?? "",
        } : {}),
      };

      // Persist to localStorage so button stays clickable after navigation
      try { localStorage.setItem(LAST_RECEIPT_KEY, JSON.stringify(receiptSnapshot)); } catch {}

      lastReceiptRef.current = receiptSnapshot;
      setHasReceipt(true);

      setCart([]); setCustomer(""); setTendered(0); setControlledOpen(false);
      // FIX (offline support): distinguish an offline-queued sale from a
      // fully-synced one so the cashier isn't misled into thinking it's
      // already in the cloud when it's actually still waiting to sync.
      if (result.offline) {
        toast.info("Sale recorded — connection was slow/unavailable, it will sync automatically once reconnected.", { duration: 10000 });
      } else {
        toast.success("Sale recorded");
      }

      setTimeout(() => {
        printReceiptViaIframe(receiptSnapshot, settings);
      }, 150);
    } finally {
      setSubmitting(false);
      // STEP 20c: an authorization covers one sale only — ask again next time.
      setAuthorizationId(null);
    }
  };

  const checkout = () => {
    if (cart.length === 0 || submitting) return;
    // STEP 37d-2: never without a branch when the pharmacy has branches
    if (branch.loaded && !sellBranch) { toast.error("Choose the branch you are selling from first."); return; }
    // STEP 19c: the Poisons Register needs a batch number for every controlled
    // item. Check BEFORE the sale is saved — otherwise the sale would go
    // through and its register entry would then be refused.
    const missingBatch = controlledInCart.filter(
      (l) => !(products.find((p) => p.id === l.productId)?.batch || "").trim()
    );
    if (missingBatch.length > 0) {
      toast.error(
        `Add a batch number in Inventory first for: ${missingBatch.map((l) => l.name).join(", ")}. The Poisons Register requires it.`,
        { duration: 10000 }
      );
      return;
    }
    if (controlledInCart.length > 0) {
      if (user?.memberRole === "Cashier") { setPinOpen(true); return; }
      setControlledOpen(true); return;
    }
    void finalizeSale();
  };

  const onPinAuthorized = (authId: string) => { setAuthorizationId(authId); setPinOpen(false); setControlledOpen(true); };

  const printReceipt = () => {
    if (!lastReceiptRef.current) { toast.error("No receipt to print"); return; }
    printReceiptViaIframe(lastReceiptRef.current, settings);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Sales Counter</h1>
          <p className="text-sm text-muted-foreground">Fast point-of-sale for the pharmacy counter</p>
          {/* STEP 37d-2: which branch's stock the sale comes out of */}
          {branch.multi && sellBranch && (
            <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
              <Building2 className="h-3.5 w-3.5 shrink-0" /> <span>Selling from <span className="font-medium text-foreground">{sellBranch.name}</span></span> {/* STEP 37d-3b: one piece of text, so it wraps as a sentence on phones */}
            </p>
          )}
        </div>
        <Button
          size="sm"
          onClick={() => {
            setQuickMode((v) => {
              const next = !v;
              if (next) { setPayment("Cash"); setCustomer(""); setTendered(0); }
              return next;
            });
          }}
          className={quickMode ? "bg-success text-success-foreground hover:bg-success/90" : ""}
          variant={quickMode ? "default" : "outline"}
        >
          <Zap className="mr-2 h-4 w-4" /> Quick Sale {quickMode ? "ON" : "OFF"}
        </Button>
      </div>

      {/* STEP 37d-2: selling needs one branch */}
      {branch.noBranch ? (
        <Card className="shadow-card">
          <CardContent className="flex items-start gap-3 p-6 text-sm">
            <Building2 className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
            <div>
              <p className="font-medium">You are not assigned to an open branch.</p>
              <p className="text-muted-foreground">Ask the Owner to add you to a branch in Settings → Team. Until then you cannot sell.</p>
            </div>
          </CardContent>
        </Card>
      ) : branch.isAll ? (
        <Card className="shadow-card">
          <CardContent className="space-y-3 p-6">
            <div className="flex items-start gap-3 text-sm">
              <Building2 className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
              <div>
                <p className="font-medium">Choose the branch you are selling from</p>
                <p className="text-muted-foreground">You are viewing all branches together. A sale always comes out of one branch's stock.</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {branch.mine.map((b) => (
                <Button key={b.id} variant="outline" onClick={() => store.setSelectedBranch(b.id)}>
                  <Building2 className="mr-2 h-4 w-4" />{b.name}{b.isMain ? " (Main)" : ""}
                </Button>
              ))}
            </div>
          </CardContent>
        </Card>
      ) : (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <div className="space-y-3 lg:col-span-3">
          <Card className="shadow-card">
            <CardHeader className="pb-3 space-y-3">
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    autoFocus
                    placeholder="Search product / type barcode..."
                    className="h-11 pl-9 text-base"
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter") return;
                      // STEP 37d-2b: a barcode (from a USB / Bluetooth scanner, which types
                      // the number and presses Enter, or typed by hand) adds the batch to
                      // sell first, and the box is emptied for the next scan
                      const term = q.trim();
                      const scan = parseScan(q); // STEP 37d-2c: also the square code (batch and expiry)
                      if (term && products.some((p) => sameBarcode(p.barcode, scan))) { e.preventDefault(); onBarcodeScanned(q); setQ(""); return; }
                      if (scan.isGs1 || (/^\d{8,14}$/.test(term) && !products.some((p) => p.name.toLowerCase().includes(term) || (p.nafdac || "").toLowerCase().includes(term)))) {
                        const elsewhere = notCarriedHere(scan); // STEP 37d-5b
                        toast.error(elsewhere ? notCarriedMsg(elsewhere.name) : `No product has the barcode ${scan.code}. Save it in Inventory (Barcode field) first.`);
                        setQ("");
                        return;
                      }
                      if (results[0]) add(results[0].id);
                    }}
                  />
                </div>
                <Button size="icon" variant="outline" className="h-11 w-11 shrink-0"
                  title="Scan barcode with camera" onClick={() => setBarcodeScanOpen(true)}>
                  <ScanLine className="h-5 w-5" />
                </Button>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant={filter === "all" ? "default" : "outline"} onClick={() => setFilter("all")}>
                  All <Badge variant="secondary" className="ml-2">{counts.all}</Badge>
                </Button>
                <Button size="sm" variant={filter === "controlled" ? "default" : "outline"} onClick={() => setFilter("controlled")}
                  className={filter === "controlled" ? "bg-destructive hover:bg-destructive/90 text-destructive-foreground" : ""}>
                  <ShieldAlert className="mr-1 h-3.5 w-3.5" /> Controlled <Badge variant="secondary" className="ml-2">{counts.controlled}</Badge>
                </Button>
                <Button size="sm" variant={filter === "low" ? "default" : "outline"} onClick={() => setFilter("low")}
                  className={filter === "low" ? "bg-warning hover:bg-warning/90 text-warning-foreground" : ""}>
                  Low stock <Badge variant="secondary" className="ml-2">{counts.low}</Badge>
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {/* FIX (mobile "only 2 products" bug): max-h-[60vh] capped this
                  box's height and made it independently scrollable — but on
                  a phone the box sits below the title, Quick Sale button,
                  search bar and filter pills, so only its first ~1 row was
                  visible in the actual viewport. Touch-scrolling inside the
                  box scrolled *within* that small internal region instead of
                  moving the page down to reveal the rest of it, making it
                  look like only 2 products existed. Below lg (where the
                  layout is a single stacked column, not the 3-column
                  dashboard), this now flows naturally with the page so the
                  whole page — including every product — scrolls together.
                  The internal 60vh scroll pane is kept from lg up, where the
                  product grid sits beside the cart in a fixed-height
                  dashboard layout and needs its own scroll region. */}
              <div className="lg:max-h-[60vh] lg:overflow-auto pr-1">
                <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
                  {pageResults.length === 0 && (
                    <div className="col-span-full py-8 text-center text-sm text-muted-foreground">
                      {products.length === 0 && branch.multi && sellBranch /* STEP 37d-5b: a new branch starts with no products */
                        ? `${sellBranch.name} has no products yet. Receive stock for it in Inventory, and the products appear here.`
                        : "No products match"}
                    </div>
                  )}
                  {pageResults.map((p) => {
                    const s = expiryStatus(p.expiry);
                    return (
                      <button key={p.id} onClick={() => add(p.id)}
                        disabled={p.quantity <= 0 || s === "expired"}
                        className={`rounded-lg border bg-card p-3 text-left transition hover:border-primary hover:shadow-card disabled:opacity-50 ${p.controlled ? "border-l-4 border-l-destructive" : ""}`}>
                        {/* STEP 37d-3b (mobile check): on phones names were cut to about ten letters
                            ("Paracetamol…"), so strengths could not be told apart: two lines there */}
                        <div className="line-clamp-2 text-sm font-medium md:line-clamp-1" title={p.name}>{p.name}</div>
                        <div className="text-[11px] text-muted-foreground line-clamp-1">{p.generic}</div>
                        <div className="mt-1 flex flex-wrap items-center justify-between gap-1" /* STEP 37d-3b: price and stock no longer touch on phones */>
                          <span className="text-sm font-semibold text-primary">{NGN(p.sellingPrice)}</span>
                          <Badge variant="outline" className={
                            s === "expired" || s === "critical" ? "border-destructive text-destructive" :
                            s === "warning" ? "border-warning text-warning" : "border-success text-success"
                          }>{p.quantity}</Badge>
                        </div>
                      </button>
                    );
                  })}
                </div>
                {results.length > 0 && (
                  <div className="flex items-center justify-between gap-2 pt-3 text-xs text-muted-foreground">
                    <span>
                      {(posSafePage - 1) * POS_PAGE_SIZE + 1}–{Math.min(posSafePage * POS_PAGE_SIZE, results.length)} of {results.length}
                    </span>
                    <div className="flex items-center gap-2">
                      <Button size="sm" variant="outline" disabled={posSafePage <= 1} onClick={() => setPosPage((p) => Math.max(1, p - 1))}>Prev</Button>
                      <span>Page {posSafePage} of {posTotalPages}</span>
                      <Button size="sm" variant="outline" disabled={posSafePage >= posTotalPages} onClick={() => setPosPage((p) => Math.min(posTotalPages, p + 1))}>Next</Button>
                    </div>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>

        <Card className="lg:col-span-2 shadow-card">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <ShoppingCart className="h-4 w-4" /> Cart ({cart.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="max-h-[280px] space-y-2 overflow-auto">
              {cart.length === 0 && (
                <div className="py-8 text-center text-sm text-muted-foreground">No items yet</div>
              )}
              {cart.map((l) => (
                <div key={l.productId} className="flex items-center gap-2 rounded-md border p-2">
                  <div className="flex-1">
                    <div className="line-clamp-1 text-sm font-medium">{l.name}</div>
                    <div className="text-[11px] text-muted-foreground">{NGN(l.price)} × {l.qty}</div>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button size="icon" variant="outline" className="h-7 w-7" onClick={() => setQty(l.productId, l.qty - 1)}><Minus className="h-3 w-3" /></Button>
                    <Input className="h-7 w-12 text-center" value={l.qty} onChange={(e) => setQty(l.productId, +e.target.value || 1)} />
                    <Button size="icon" variant="outline" className="h-7 w-7" onClick={() => setQty(l.productId, l.qty + 1)}><Plus className="h-3 w-3" /></Button>
                    <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => remove(l.productId)}><Trash2 className="h-3 w-3 text-destructive" /></Button>
                  </div>
                </div>
              ))}
            </div>

            {/* Totals */}
            <div className="space-y-1.5 border-t pt-3">
              <div className="flex justify-between text-sm">
                <span>Subtotal</span><span>{NGN(subtotal)}</span>
              </div>
              {vatEnabled && (
                <div className="flex justify-between text-sm text-muted-foreground">
                  <span>VAT ({vatRate}%)</span><span>{NGN(vatAmount)}</span>
                </div>
              )}
              <div className="flex items-center justify-between text-base font-semibold">
                <span>Total</span><span className="text-primary">{NGN(total)}</span>
              </div>
            </div>

            <div className="space-y-2">
              <div>
                <Label className="text-xs">Payment method</Label>
                <Select value={payment} onValueChange={(v: any) => setPayment(v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Cash">Cash</SelectItem>
                    <SelectItem value="POS">POS (Card)</SelectItem>
                    <SelectItem value="Bank Transfer">Bank Transfer</SelectItem>
                    <SelectItem value="Mobile Money">Mobile Money</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {!quickMode && payment === "Cash" && (
                <div>
                  <Label className="text-xs">Cash tendered</Label>
                  <Input type="number" value={tendered} onChange={(e) => setTendered(+e.target.value)} />
                  {tendered > 0 && (
                    <div className="mt-1 text-xs text-muted-foreground">
                      Change: <span className="font-semibold text-success">{NGN(change)}</span>
                    </div>
                  )}
                </div>
              )}
              {!quickMode && (
                <div>
                  <Label className="text-xs">Customer (optional)</Label>
                  <Input value={customer} onChange={(e) => setCustomer(e.target.value)} placeholder="Walk-in" />
                </div>
              )}
            </div>

            <Button className="w-full" size="lg" onClick={checkout} disabled={cart.length === 0 || submitting}>
              {submitting ? "Saving sale..." : `Complete Sale · ${NGN(total)}`}
            </Button>
            <Button variant="outline" className="w-full" size="sm"
              onClick={printReceipt}
              disabled={!hasReceipt}>
              <Printer className="mr-2 h-4 w-4" /> Print last receipt
            </Button>
          </CardContent>
        </Card>
      </div>
      )}

      <BarcodeScanner open={barcodeScanOpen} onOpenChange={setBarcodeScanOpen}
        onScanned={onBarcodeScanned} title="Scan Product Barcode" />
      <PinAuthDialog open={pinOpen} onOpenChange={setPinOpen} onAuthorized={onPinAuthorized}
        branchId={sellBranch?.id ?? null} branchName={branch.multi ? sellBranch?.name ?? "" : ""} /* STEP 37d-3b */ />
      <ControlledDispenseDialog open={controlledOpen} onOpenChange={setControlledOpen}
        items={controlledInCart} onConfirm={finalizeSale} />
    </div>
  );
}

function ControlledDispenseDialog({ open, onOpenChange, items, onConfirm }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  items: CartLine[];
  onConfirm: (forms: Record<string, { patientName: string; patientPhone: string; prescriber: string; prescriberRegNo: string; prescriptionRef: string }>) => void;
}) {
  const [forms, setForms] = useState<Record<string, any>>({});
  const update = (id: string, field: string, value: string) =>
    setForms((f) => ({ ...f, [id]: { ...(f[id] || {}), [field]: value } }));

  const submit = () => {
    for (const it of items) {
      const f = forms[it.productId] || {};
      // STEP 19c: MDCN / Reg No is required by the database (Poisons Register).
      if (!f.patientName?.trim() || !f.prescriber?.trim() || !f.prescriberRegNo?.trim() || !f.prescriptionRef?.trim()) {
        toast.error(`Fill required fields for ${it.name}`); return;
      }
    }
    const clean: any = {};
    for (const it of items) {
      const f = forms[it.productId] || {};
      clean[it.productId] = {
        patientName: (f.patientName || "").trim(),
        patientPhone: (f.patientPhone || "").trim(),
        prescriber: (f.prescriber || "").trim(),
        prescriberRegNo: (f.prescriberRegNo || "").trim(),
        prescriptionRef: (f.prescriptionRef || "").trim(),
      };
    }
    onConfirm(clean);
    setForms({});
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive">
            <ShieldAlert className="h-5 w-5" /> Controlled Drug Dispensing Form
          </DialogTitle>
        </DialogHeader>
        <p className="text-xs text-muted-foreground">
          Statutory record required (PCN / NDLEA). Complete one form per controlled item.
        </p>
        <div className="space-y-4">
          {items.map((it) => (
            <div key={it.productId} className="rounded-md border border-destructive/40 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <div className="font-medium text-sm">{it.name}</div>
                <Badge variant="outline" className="border-destructive text-destructive">Qty {it.qty}</Badge>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-sm">
                <div><Label className="text-xs">Patient name *</Label><Input value={forms[it.productId]?.patientName || ""} onChange={(e) => update(it.productId, "patientName", e.target.value)} /></div>
                <div><Label className="text-xs">Patient phone</Label><Input value={forms[it.productId]?.patientPhone || ""} onChange={(e) => update(it.productId, "patientPhone", e.target.value)} /></div>
                <div><Label className="text-xs">Prescriber (Doctor) *</Label><Input value={forms[it.productId]?.prescriber || ""} onChange={(e) => update(it.productId, "prescriber", e.target.value)} /></div>
                <div><Label className="text-xs">MDCN / Reg No *</Label><Input value={forms[it.productId]?.prescriberRegNo || ""} onChange={(e) => update(it.productId, "prescriberRegNo", e.target.value)} /></div>
                <div className="md:col-span-2"><Label className="text-xs">Prescription Ref *</Label><Input value={forms[it.productId]?.prescriptionRef || ""} onChange={(e) => update(it.productId, "prescriptionRef", e.target.value)} placeholder="e.g. RX-2026-00123" /></div>
              </div>
            </div>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit} className="bg-destructive hover:bg-destructive/90 text-destructive-foreground">Save & complete sale</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// STEP 20c: the PIN is checked by the DATABASE (verify_pharmacist_pin), not
// in the browser. PINs are stored with bcrypt and cannot be read by staff;
// 5 wrong attempts lock PIN entry for 15 minutes; a correct PIN returns a
// one-sale authorization that the database requires for a Cashier's
// Poisons Register entry, and the authorizing pharmacist is recorded.
// STEP 37d-3b: the PIN is checked for the branch the sale is made in: only a
// pharmacist who works in that branch (or the Owner) can approve it, and the
// approval is only valid for that branch's Poisons Register.
type PinResult = {
  ok?: boolean; authorization_id?: string; pharmacist?: string;
  reason?: "format" | "wrong_pin" | "locked" | "not_in_branch"; attempts_left?: number; minutes?: number;
  branch?: string; // STEP 37d-3b: the branch's name (not_in_branch)
};

function PinAuthDialog({ open, onOpenChange, onAuthorized, branchId, branchName }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onAuthorized: (authorizationId: string) => void;
  branchId: string | null;   // STEP 37d-3b: the branch of the sale (null: the person's branch)
  branchName: string;        // STEP 37d-3b: shown when the pharmacy has several branches
}) {
  const [pin, setPin] = useState("");
  const [loading, setLoading] = useState(false);

  const verify = async () => {
    if (loading) return;
    if (pin.length !== 4 || !/^\d{4}$/.test(pin)) { toast.error("Enter a valid 4-digit PIN"); return; }
    setLoading(true);
    try {
      const { data, error } = await (supabase.rpc as any)("verify_pharmacist_pin", { p_pin: pin, p_branch_id: branchId }); // STEP 37d-3b: + branch
      if (error) {
        toast.error(`The PIN could not be checked: ${error.message}. Check the connection and try again.`, { duration: 8000 });
        return;
      }
      const r = (data || {}) as PinResult;
      if (r.ok && r.authorization_id) {
        toast.success(`Authorized by ${r.pharmacist || "pharmacist"} ✓`);
        setPin("");
        onAuthorized(r.authorization_id);
        return;
      }
      setPin("");
      if (r.reason === "locked") {
        toast.error(`Too many wrong PINs. PIN entry is locked for ${r.minutes ?? 15} minute(s). Every attempt is recorded in the Audit Trail.`, { duration: 10000 });
      } else if (r.reason === "not_in_branch") {
        // STEP 37d-3b: the PIN is right, but its pharmacist does not work in this branch
        const left = r.attempts_left ?? 0;
        toast.error(`This PIN belongs to a pharmacist who does not work in ${r.branch || "this branch"}. Ask a pharmacist of this branch, or the Owner, to enter their PIN. ` +
          (left > 0 ? `${left} attempt${left === 1 ? "" : "s"} left before a 15-minute lock.` : "PIN entry is now locked for 15 minutes."), { duration: 10000 });
      } else if (r.reason === "wrong_pin") {
        const left = r.attempts_left ?? 0;
        toast.error(left > 0
          ? `Incorrect PIN — ${left} attempt${left === 1 ? "" : "s"} left before a 15-minute lock`
          : "Incorrect PIN — PIN entry is now locked for 15 minutes", { duration: 8000 });
      } else {
        toast.error("Enter a valid 4-digit PIN");
      }
    } finally { setLoading(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) setPin(""); onOpenChange(o); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive">
            <KeyRound className="h-5 w-5" /> Pharmacist Authorization Required
          </DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          This sale contains controlled substances. A pharmacist must enter their PIN to authorize.
          The pharmacist will be recorded in the Poisons Register as authorizing this sale.
        </p>
        {/* STEP 37d-3b: only a pharmacist of this branch (or the Owner) can approve */}
        {branchName && (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Building2 className="h-3.5 w-3.5 shrink-0" /> <span>Branch: <span className="font-medium text-foreground">{branchName}</span> · a pharmacist who works here, or the Owner</span>
          </p>
        )}
        <div className="space-y-3 py-2">
          <Label className="text-xs">Pharmacist PIN (4 digits)</Label>
          <Input type="password" inputMode="numeric" maxLength={4} placeholder="••••" value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
            onKeyDown={(e) => e.key === "Enter" && verify()}
            className="text-center text-2xl tracking-widest" autoFocus />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => { setPin(""); onOpenChange(false); }}>Cancel</Button>
          <Button onClick={verify} disabled={loading || pin.length !== 4}
            className="bg-destructive hover:bg-destructive/90 text-destructive-foreground">
            {loading ? "Verifying…" : "Authorize"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
