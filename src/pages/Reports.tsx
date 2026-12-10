import { useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useStore, store, usePlan, useBranchProducts, useBranchSales, useBranchDispenses, useBranchAudit, useBranchScope, productSellValue } from "@/lib/store"; // STEP 37d-3b: + branch; STEP 37d-5b: + productSellValue
import { canSeeMargins } from "@/lib/permissions";
import { NGN, expiryStatus, daysUntil } from "@/lib/format";
import { format, startOfDay } from "date-fns";
import { FileDown, FileText, ShieldCheck, History, Loader2, Building2 } from "lucide-react"; // STEP 37d-3b: + Building2
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import { UpgradePrompt } from "@/components/UpgradePrompt";
import { toast } from "sonner";

// STEP 31h: a product can be saved without an expiry date (products added
// through the API before Step 31e, or a CSV import without that column). The
// Expiry tab showed it with format(new Date("")), which throws "Invalid time
// value". Because the tab's rows are built when the page opens (even while
// another tab is showing), the WHOLE Reports page crashed ("Something went
// wrong"). Its status also showed as "safe". Such products now show
// "No expiry" and are listed last in the expiry lists, the Excel and the PDFs.
const hasExpiry = (p: { expiry?: string | null }) => !!p.expiry && Number.isFinite(new Date(p.expiry).getTime());

export default function Reports() {
  // STEP 37d-3b: everything on this page is for the branch chosen at the top
  // of the screen ("All branches": the whole pharmacy, stock added up). The
  // Inspection Ready PDF is per branch: it prints that branch's premises and
  // PCN licence, its stock, its Poisons Register and its audit entries.
  const sales = useBranchSales();
  const products = useBranchProducts();
  const dispenses = useBranchDispenses();
  const audit = useBranchAudit();
  const scope = useBranchScope();
  const withBranch = scope.multi || scope.showBranch; // the pharmacy has (or had) several branches
  const extendedLoaded = useStore((s) => s.extendedSalesLoaded);
  // STEP 14b-2: profit, cost and margin figures only for the Owner and
  // staff with margin access (the database enforces the same rule).
  const user = useStore((s) => s.user);
  const showMargins = canSeeMargins(user);
  const [from, setFrom] = useState(format(new Date(Date.now() - 6 * 86400000), "yyyy-MM-dd"));
  const [to, setTo] = useState(format(new Date(), "yyyy-MM-dd"));
  const [extLoading, setExtLoading] = useState(false);

  const plan = usePlan();
  const isPro = plan.tier === "pro";
  const maxDays = plan.plan?.maxSalesHistoryDays ?? 0;
  const extButtonLabel = maxDays === -1 ? "Load all sales history" : `Load last ${maxDays} days`;

  // Show the banner when user picks a from-date older than 90 days and hasn't loaded extended yet
  const fromMs = new Date(from).getTime();
  const cutoff90Ms = Date.now() - 90 * 86400000;
  const fromIsOlderThan90 = fromMs < cutoff90Ms;

  const handleLoadExtended = async () => {
    setExtLoading(true);
    const result = await store.loadExtendedSalesHistory();
    setExtLoading(false);
    if (!result.ok) toast.error("Failed to load history: " + result.error);
  };

  // STEP 37d-3b: "-ikeja-branch" / "-all-branches" in exported file names ("" with one branch)
  const fileTag = scope.label ? "-" + scope.label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") : "";

  const inRange = useMemo(() => {
    const f = startOfDay(new Date(from)).getTime();
    const t = startOfDay(new Date(to)).getTime() + 86400000;
    return sales.filter((s) => { const x = new Date(s.createdAt).getTime(); return x >= f && x < t; });
  }, [sales, from, to]);

  const totals = inRange.reduce((a, s) => ({ rev: a.rev + s.total, profit: a.profit + (s.profit ?? 0), count: a.count + 1 }), { rev: 0, profit: 0, count: 0 });

  // STEP 31i: the same rules as the Dashboard and Inventory. Archived products
  // are not stock: they are left out of the Stock tab, the stock values and the
  // Inspection PDF's "Stock On Hand". Expiry lists show only stock above 0,
  // archived products included (they still have to be disposed of) and labelled.
  // Stock Movement shows an archived product only if it sold in the period.
  const activeProducts = products.filter((p) => p.active !== false);
  const archivedTag = (p: { active?: boolean }) => (p.active === false ? " (archived)" : "");

  // STEP 31h: no expiry date -> status "no expiry", no day count, listed last
  const expiryRows = products.filter((p) => p.quantity > 0 /* STEP 31i */).map((p) => hasExpiry(p)
      ? { ...p, status: expiryStatus(p.expiry) as string, days: daysUntil(p.expiry) as number | null }
      : { ...p, status: "no expiry", days: null as number | null })
    .sort((a, b) => (a.days === null ? 1 : 0) - (b.days === null ? 1 : 0) || (a.days ?? 0) - (b.days ?? 0));

  const canViewCost = products.some((p) => p.costPrice != null);
  const stockCostValue = activeProducts.reduce((a, p) => a + p.quantity * (p.costPrice ?? 0), 0); // STEP 31i
  const stockSellValue = activeProducts.reduce((a, p) => a + productSellValue(p), 0);    // STEP 31i; STEP 37d-5b: at each branch's price

  const profitMap = new Map<string, { name: string; units: number; revenue: number; profit: number }>();
  for (const s of inRange) {
    for (const it of s.items) {
      const cur = profitMap.get(it.productId) || { name: it.name, units: 0, revenue: 0, profit: 0 };
      const cost = it.cost ?? products.find((p) => p.id === it.productId)?.costPrice ?? 0;
      cur.units += it.qty; cur.revenue += it.qty * it.price; cur.profit += it.qty * (it.price - cost);
      profitMap.set(it.productId, cur);
    }
  }
  const profitRows = [...profitMap.values()].sort((a, b) => b.profit - a.profit);

  const movementMap = new Map<string, { name: string; sold: number; revenue: number }>();
  for (const s of inRange) {
    for (const it of s.items) {
      const cur = movementMap.get(it.productId) || { name: it.name, sold: 0, revenue: 0 };
      cur.sold += it.qty; cur.revenue += it.qty * it.price;
      movementMap.set(it.productId, cur);
    }
  }
  const movementRows = products
    .filter((p) => p.active !== false || (movementMap.get(p.id)?.sold || 0) > 0) // STEP 31i
    .map((p) => {
    const m = movementMap.get(p.id);
    return { id: p.id, name: p.name + archivedTag(p) /* STEP 31i */, batch: p.batch, opening: p.quantity + (m?.sold || 0), sold: m?.sold || 0, closing: p.quantity, revenue: m?.revenue || 0 };
  }).sort((a, b) => b.sold - a.sold);

  const inspectionReadyPdf = () => {
    // STEP 37d-3b: each branch is its own premises with its own licence and register
    if (scope.multi && scope.all) {
      toast.error("Each branch has its own inspection report. Choose the branch at the top of the screen first.", { duration: 8000 });
      return;
    }
    try {
    const doc = new jsPDF();
    const pageW = doc.internal.pageSize.getWidth();
    const s = (v: any, fb = "—") => (v === undefined || v === null || v === "" ? fb : String(v));
    const prem = scope.premises; // STEP 37d-3b: the branch's premises (the pharmacy's with one branch)
    const br = scope.current ? 5 : 0; // STEP 37d-3b: room for the branch's name
    doc.setFontSize(16); doc.setFont("helvetica", "bold");
    doc.text(s(prem.name, "Pharmacy"), pageW / 2, 16, { align: "center" });
    doc.setFontSize(10); doc.setFont("helvetica", "normal");
    if (scope.current) doc.text(`Branch: ${prem.branchName}`, pageW / 2, 22, { align: "center" });
    doc.text(s(prem.address), pageW / 2, 22 + br, { align: "center" });
    doc.text(`Tel: ${s(prem.phone)}  ·  PCN License: ${s(prem.premiseLicense)}`, pageW / 2, 27 + br, { align: "center" });
    doc.setFontSize(13); doc.setFont("helvetica", "bold");
    doc.text("INSPECTION-READY COMPLIANCE REPORT", pageW / 2, 36 + br, { align: "center" });
    doc.setFontSize(9); doc.setFont("helvetica", "normal");
    doc.text(`Period: ${s(from)} to ${s(to)}  ·  Generated: ${format(new Date(), "dd MMM yyyy HH:mm")}`, pageW / 2, 41 + br, { align: "center" });

    let y = 48 + br;
    const section = (title: string) => {
      doc.setFontSize(11); doc.setFont("helvetica", "bold");
      doc.text(title, 14, y); y += 3;
    };

    section("1. Sales Summary");
    autoTable(doc, {
      startY: y, styles: { fontSize: 8 }, headStyles: { fillColor: [22, 160, 110] },
      head: [["Metric", "Value"]],
      body: [["Transactions", String(totals.count)], ["Revenue", NGN(totals.rev)], ...(showMargins ? [["Profit", NGN(totals.profit)]] : [])],
    });
    y = (doc as any).lastAutoTable.finalY + 6;

    section("2. Stock On Hand");
    autoTable(doc, {
      startY: y, styles: { fontSize: 7 }, headStyles: { fillColor: [22, 160, 110] },
      head: [["Drug", "NAFDAC", "Batch", "Expiry", "Qty", "Value (cost)"]],
      body: activeProducts.map((p) => [p.name, p.nafdac, p.batch, p.expiry, p.quantity, p.costPrice != null ? NGN(p.quantity * p.costPrice) : "—"]), // STEP 31i
    });
    y = (doc as any).lastAutoTable.finalY + 6;

    if (y > 240) { doc.addPage(); y = 20; }
    section("3. Expiry Watch (sorted by days left)");
    autoTable(doc, {
      startY: y, styles: { fontSize: 7 }, headStyles: { fillColor: [200, 60, 60] },
      head: [["Drug", "Batch", "Expiry", "Days", "Status", "Qty"]],
      body: expiryRows.slice(0, 50).map((p) => [p.name + archivedTag(p) /* STEP 31i */, p.batch, p.expiry || "No expiry", p.days === null ? "—" : String(p.days), p.status, String(p.quantity)]), // STEP 31h
    });
    y = (doc as any).lastAutoTable.finalY + 6;

    if (y > 220) { doc.addPage(); y = 20; }
    section("4. Controlled Substances Register");
    autoTable(doc, {
      startY: y, styles: { fontSize: 7 }, headStyles: { fillColor: [180, 50, 50] },
      head: [["Date", "Drug", "Batch", "Qty", "Patient", "Prescriber", "Rx Ref"]],
      body: dispenses.map((d) => [
        format(new Date(d.at), "dd-MM-yyyy"), d.productName, d.batch, String(d.quantity),
        d.patientName, `${d.prescriber}${d.prescriberRegNo ? " / "+d.prescriberRegNo : ""}`, d.prescriptionRef,
      ]),
    });
    y = (doc as any).lastAutoTable.finalY + 6;

    if (y > 240) { doc.addPage(); y = 20; }
    section("5. Audit Trail (recent 50 entries)");
    autoTable(doc, {
      startY: y, styles: { fontSize: 7 }, headStyles: { fillColor: [22, 100, 160] },
      head: [["When", "User", "Action", "Target", "Detail"]],
      body: audit.slice(0, 50).map((a) => [
        format(new Date(a.at), "dd-MM HH:mm"), a.user, a.action, a.target, a.detail || "",
      ]),
    });

    const pages = doc.getNumberOfPages();
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i);
      doc.setFontSize(8); doc.setTextColor(120);
      doc.text(`${s(prem.name, "Pharmacy")}${scope.current ? ` (${prem.branchName})` : ""} — Inspection Report — Page ${i} of ${pages}`, pageW / 2, doc.internal.pageSize.getHeight() - 8, { align: "center" });
    }

    doc.save(`inspection-ready${fileTag}-${format(new Date(), "yyyy-MM-dd")}.pdf`); // STEP 37d-3b: + branch
    } catch (err) {
      console.error("Inspection PDF failed:", err);
      alert("Failed to generate Inspection PDF: " + (err as Error)?.message);
    }
  };

  // STEP 37d-3b: the branch (or "All branches") is printed on every export and is part of its file name
  const exportPDF = (title: string, head: string[], body: any[][]) => {
    const doc = new jsPDF();
    doc.setFontSize(14); doc.text("PharmaGuard NG", 14, 14);
    doc.setFontSize(10); doc.text(scope.label ? `${title} — ${scope.label}` : title, 14, 21);
    doc.text(`Generated ${format(new Date(), "dd MMM yyyy HH:mm")}`, 14, 27);
    autoTable(doc, { head: [head], body, startY: 32, styles: { fontSize: 9 }, headStyles: { fillColor: [22, 160, 110] } });
    doc.save(`${title.toLowerCase().replace(/\s+/g, "-")}${fileTag}-${format(new Date(), "yyyy-MM-dd")}.pdf`);
  };
  const exportXLSX = (name: string, rows: any[]) => {
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, name);
    XLSX.writeFile(wb, `${name.toLowerCase().replace(/\s+/g, "-")}${fileTag}-${format(new Date(), "yyyy-MM-dd")}.xlsx`);
  };

  if (!plan.canReports) return <div className="p-6"><UpgradePrompt feature="Reports & Exports" requiredPlan="basic" description="Full sales reports, profit analysis, stock movement, and CSV/PDF exports." /></div>;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Reports & Compliance</h1>
          <p className="text-sm text-muted-foreground">Generate sales, stock, expiry, movement and statutory inspection reports</p>
          {/* STEP 37d-3b: whose figures these are */}
          {scope.label && (
            <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
              <Building2 className="h-3.5 w-3.5 shrink-0" /> <span>{scope.current ? <>Branch: <span className="font-medium text-foreground">{scope.label}</span></> : "All branches together (stock added up)"}</span>
            </p>
          )}
        </div>
        <Button size="sm" variant="outline" onClick={inspectionReadyPdf}>
          <ShieldCheck className="mr-1 h-4 w-4" />Inspection Ready PDF
        </Button>
      </div>

      <Card className="shadow-card">
        <CardContent className="flex flex-wrap items-end gap-3 p-4">
          <div><Label className="text-xs">From</Label><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div><Label className="text-xs">To</Label><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
          <div className={`ml-auto grid ${showMargins ? "grid-cols-3" : "grid-cols-2"} gap-3 text-sm`}>
            <Stat label="Revenue" v={NGN(totals.rev)} />
            {showMargins && <Stat label="Profit" v={NGN(totals.profit)} />}
            <Stat label="Transactions" v={String(totals.count)} />
          </div>

          {/* Extended history banner — shows when Pro user picks a date older than 90 days */}
          {isPro && !extendedLoaded && fromIsOlderThan90 && (
            <div className="w-full flex items-center justify-between rounded-lg border border-dashed border-muted-foreground/40 bg-muted/30 px-4 py-3 text-sm mt-1">
              <div className="flex items-center gap-2 text-muted-foreground">
                <History className="h-4 w-4 shrink-0" />
                <span>Showing last 90 days. Load full history to report on this date range.</span>
              </div>
              <Button size="sm" variant="outline" onClick={handleLoadExtended} disabled={extLoading}>
                {extLoading ? <><Loader2 className="mr-2 h-3 w-3 animate-spin" />Loading...</> : extButtonLabel}
              </Button>
            </div>
          )}

          {isPro && extendedLoaded && (
            <div className="w-full flex items-center gap-2 rounded-lg border border-dashed border-success/40 bg-success/5 px-4 py-2 text-xs text-success mt-1">
              <History className="h-3.5 w-3.5 shrink-0" />
              Full sales history loaded
            </div>
          )}
        </CardContent>
      </Card>

      <Tabs defaultValue="sales">
        <TabsList className="flex flex-wrap h-auto">
          <TabsTrigger value="sales">Sales</TabsTrigger>
          {showMargins && <TabsTrigger value="profit">Profit</TabsTrigger>}
          <TabsTrigger value="stock">Stock</TabsTrigger>
          <TabsTrigger value="expiry">Expiry</TabsTrigger>
          <TabsTrigger value="movement">Stock Movement</TabsTrigger>
        </TabsList>

        <TabsContent value="sales">
          <Card className="shadow-card">
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <CardTitle className="text-base">Sales report</CardTitle>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => exportXLSX("Sales", inRange.map((s) => ({
                  Date: format(new Date(s.createdAt), "yyyy-MM-dd HH:mm"), Receipt: s.id.slice(0,8).toUpperCase(),
                  ...(withBranch ? { Branch: scope.branchName(s.branchId) } : {}), // STEP 37d-3b
                  Items: s.items.length, Total: s.total, ...(showMargins ? { Profit: s.profit } : {}), Payment: s.payment, Cashier: s.cashier,
                })))}><FileDown className="mr-1 h-4 w-4" />Excel</Button>
                <Button size="sm" variant="outline" onClick={() => exportPDF("Sales Report",
                  ["Date","Receipt", ...(scope.showBranch ? ["Branch"] : []),"Items","Total", ...(showMargins ? ["Profit"] : []),"Payment"],
                  inRange.map((s) => [format(new Date(s.createdAt), "dd MMM HH:mm"), s.id.slice(0,8).toUpperCase(), ...(scope.showBranch ? [scope.branchName(s.branchId)] : []), s.items.length, s.total.toFixed(2), ...(showMargins ? [s.profit != null ? s.profit.toFixed(2) : "—"] : []), s.payment])
                )}><FileText className="mr-1 h-4 w-4" />PDF</Button>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader><TableRow>
                    <TableHead>Date</TableHead><TableHead>Receipt</TableHead>{scope.showBranch && <TableHead>Branch</TableHead> /* STEP 37d-3b */}<TableHead>Items</TableHead>
                    <TableHead className="text-right">Total</TableHead>{showMargins && <TableHead className="text-right">Profit</TableHead>}
                    <TableHead>Payment</TableHead><TableHead>Cashier</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {inRange.length === 0 && <TableRow><TableCell colSpan={(showMargins ? 7 : 6) + (scope.showBranch ? 1 : 0)} className="py-8 text-center text-sm text-muted-foreground">No sales in range</TableCell></TableRow>}
                    {inRange.map((s) => (
                      <TableRow key={s.id}>
                        <TableCell className="text-xs">{format(new Date(s.createdAt), "dd MMM yyyy HH:mm")}</TableCell>
                        <TableCell className="text-xs font-mono">{s.id.slice(0,8).toUpperCase()}</TableCell>
                        {scope.showBranch && <TableCell className="whitespace-nowrap text-xs">{scope.branchName(s.branchId)}</TableCell> /* STEP 37d-3b */}
                        <TableCell>{s.items.length}</TableCell>
                        <TableCell className="text-right font-medium">{NGN(s.total)}</TableCell>
                        {showMargins && <TableCell className="text-right text-success">{s.profit != null ? NGN(s.profit) : "—"}</TableCell>}
                        <TableCell><Badge variant="outline">{s.payment}</Badge></TableCell>
                        <TableCell className="text-xs">{s.cashier}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {showMargins && <TabsContent value="profit">
          <Card className="shadow-card">
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <CardTitle className="text-base">Profit by product</CardTitle>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => exportXLSX("Profit", profitRows.map((r) => ({
                  Product: r.name, UnitsSold: r.units, Revenue: r.revenue, Profit: r.profit,
                })))}><FileDown className="mr-1 h-4 w-4" />Excel</Button>
                <Button size="sm" variant="outline" onClick={() => exportPDF("Profit by Product",
                  ["Product","Units","Revenue","Profit"],
                  profitRows.map((r) => [r.name, r.units, r.revenue.toFixed(2), r.profit.toFixed(2)])
                )}><FileText className="mr-1 h-4 w-4" />PDF</Button>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader><TableRow>
                    <TableHead>Product</TableHead>
                    <TableHead className="text-right">Units</TableHead>
                    <TableHead className="text-right">Revenue</TableHead>
                    <TableHead className="text-right">Profit</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {profitRows.length === 0 && <TableRow><TableCell colSpan={4} className="py-8 text-center text-sm text-muted-foreground">No sales in range</TableCell></TableRow>}
                    {profitRows.map((r, i) => (
                      <TableRow key={i}>
                        <TableCell className="font-medium">{r.name}</TableCell>
                        <TableCell className="text-right">{r.units}</TableCell>
                        <TableCell className="text-right">{NGN(r.revenue)}</TableCell>
                        <TableCell className="text-right text-success">{NGN(r.profit)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>}

        <TabsContent value="stock">
          <div className="mb-3 flex flex-wrap gap-2 text-sm">
            {showMargins && <Badge variant="outline" className="border-info text-info">Stock value (cost): {NGN(stockCostValue)}</Badge>}
            <Badge variant="outline" className="border-success text-success">Stock value (retail): {NGN(stockSellValue)}</Badge>
            {showMargins && <Badge variant="outline">Potential margin: {NGN(stockSellValue - stockCostValue)}</Badge>}
          </div>
          <Card className="shadow-card">
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <CardTitle className="text-base">Stock report <span className="text-xs font-normal text-muted-foreground">· archived products not included (as on the Dashboard)</span></CardTitle>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => exportXLSX("Stock", activeProducts.map((p) => ({ // STEP 31i
                  Name: p.name, Generic: p.generic, NAFDAC: p.nafdac, Batch: p.batch, Expiry: p.expiry,
                  Quantity: p.quantity, ...(showMargins ? { Cost: p.costPrice, Value: p.quantity * (p.costPrice ?? 0) } : {}), Price: p.sellingPrice, Supplier: p.supplier,
                })))}><FileDown className="mr-1 h-4 w-4" />Excel</Button>
                <Button size="sm" variant="outline" onClick={() => exportPDF("Stock Report",
                  ["Name","NAFDAC","Batch","Expiry","Qty", ...(showMargins ? ["Cost"] : []),"Price"],
                  activeProducts.map((p) => [p.name, p.nafdac, p.batch, p.expiry, p.quantity, ...(showMargins ? [p.costPrice] : []), p.sellingPrice]) // STEP 31i
                )}><FileText className="mr-1 h-4 w-4" />PDF</Button>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader><TableRow>
                    <TableHead>Name</TableHead><TableHead>NAFDAC</TableHead><TableHead className="text-right">Qty</TableHead>
                    {showMargins && <TableHead className="text-right">Value</TableHead>}<TableHead>Supplier</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {activeProducts.map((p) => ( // STEP 31i: archived products are not stock
                      <TableRow key={p.id}>
                        <TableCell><div className="font-medium">{p.name}</div><div className="text-xs text-muted-foreground">{p.generic}</div></TableCell>
                        <TableCell className="text-xs">{p.nafdac}</TableCell>
                        <TableCell className="text-right">{p.quantity}</TableCell>
                        {showMargins && <TableCell className="text-right">{NGN(p.quantity * (p.costPrice ?? 0))}</TableCell>}
                        <TableCell className="text-xs">{p.supplier}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="expiry">
          <Card className="shadow-card">
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <CardTitle className="text-base">Expiry report <span className="text-xs font-normal text-muted-foreground">· stock above 0 only; archived products included and labelled (as on the Dashboard)</span></CardTitle>
              <div className="flex gap-2">
                {/* STEP 31h: "No expiry" / empty day count instead of a blank date and "NaN" */}
                <Button size="sm" variant="outline" onClick={() => exportXLSX("Expiry", expiryRows.map((p) => ({
                  Name: p.name + archivedTag(p) /* STEP 31i */, Batch: p.batch, Expiry: p.expiry || "No expiry", DaysLeft: p.days ?? "", Status: p.status, Quantity: p.quantity,
                })))}><FileDown className="mr-1 h-4 w-4" />Excel</Button>
                <Button size="sm" variant="outline" onClick={() => exportPDF("Expiry Report",
                  ["Name","Batch","Expiry","Days","Status","Qty"],
                  expiryRows.map((p) => [p.name + archivedTag(p) /* STEP 31i */, p.batch, p.expiry || "No expiry", p.days ?? "—", p.status, p.quantity])
                )}><FileText className="mr-1 h-4 w-4" />PDF</Button>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader><TableRow>
                    <TableHead>Name</TableHead><TableHead>Batch</TableHead><TableHead>Expiry</TableHead>
                    <TableHead>Status</TableHead><TableHead className="text-right">Qty</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {expiryRows.length === 0 && <TableRow><TableCell colSpan={5} className="py-8 text-center text-sm text-muted-foreground">No products in stock</TableCell></TableRow>}
                    {expiryRows.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell className="font-medium">
                          {p.name}
                          {p.active === false && <span className="ml-1 text-xs font-normal text-muted-foreground">(archived)</span> /* STEP 31i */}
                        </TableCell>
                        <TableCell className="text-xs">{p.batch}</TableCell>
                        <TableCell className="text-xs">
                          {/* STEP 31h: this line crashed the whole Reports page for a product with no expiry date */}
                          {p.days !== null
                            ? <>{format(new Date(p.expiry), "dd MMM yyyy")} <span className="text-muted-foreground">({p.days < 0 ? `${-p.days}d ago` : `${p.days}d`})</span></>
                            : <span className="text-warning" title="No expiry date on file — edit the product in Inventory to add it">No expiry</span>}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className={
                            p.status === "expired" || p.status === "critical" ? "border-destructive text-destructive" :
                            p.status === "warning" || p.status === "no expiry" ? "border-warning text-warning" : // STEP 31h
                            "border-success text-success"
                          }>{p.status}</Badge>
                        </TableCell>
                        <TableCell className="text-right">{p.quantity}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="movement">
          <Card className="shadow-card">
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <CardTitle className="text-base">Stock movement ({from} → {to})</CardTitle>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => exportXLSX("Stock-Movement", movementRows.map((r) => ({
                  Product: r.name, Batch: r.batch, OpeningStock: r.opening, UnitsSold: r.sold, ClosingStock: r.closing, Revenue: r.revenue,
                })))}><FileDown className="mr-1 h-4 w-4" />Excel</Button>
                <Button size="sm" variant="outline" onClick={() => exportPDF("Stock Movement",
                  ["Product","Batch","Opening","Sold","Closing","Revenue"],
                  movementRows.map((r) => [r.name, r.batch, r.opening, r.sold, r.closing, r.revenue.toFixed(2)])
                )}><FileText className="mr-1 h-4 w-4" />PDF</Button>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader><TableRow>
                    <TableHead>Product</TableHead><TableHead>Batch</TableHead>
                    <TableHead className="text-right">Opening</TableHead>
                    <TableHead className="text-right">Sold</TableHead>
                    <TableHead className="text-right">Closing</TableHead>
                    <TableHead className="text-right">Revenue</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {movementRows.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell className="font-medium">{r.name}</TableCell>
                        <TableCell className="text-xs">{r.batch}</TableCell>
                        <TableCell className="text-right">{r.opening}</TableCell>
                        <TableCell className="text-right font-medium">{r.sold}</TableCell>
                        <TableCell className="text-right">{r.closing}</TableCell>
                        <TableCell className="text-right">{NGN(r.revenue)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

function Stat({ label, v }: { label: string; v: string }) {
  return (
    <div className="rounded-md border bg-muted/40 px-3 py-2">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className="font-semibold">{v}</div>
    </div>
  );
}
