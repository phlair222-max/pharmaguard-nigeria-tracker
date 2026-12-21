import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { store, useStore, useBranchProducts, useBranchDispenses, useBranchSales, useBranchScope } from "@/lib/store"; // STEP 37d-3b: + branch
import { useBranch, useRegisterTransfers, transferLabel, type RegisterTransferLine } from "@/lib/store"; // STEP 37e-3
import { NGN } from "@/lib/format";
import { format } from "date-fns";
import { ShieldAlert, ClipboardPlus, FileDown, ShieldCheck, PackagePlus, Lock, RefreshCw, Building2, ArrowLeftRight, Truck } from "lucide-react"; // STEP 36j: + RefreshCw; STEP 37d-3b: + Building2; STEP 37e-3: + ArrowLeftRight, Truck
import { toast } from "sonner";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { usePlan, useLiveRefresh } from "@/lib/store"; // STEP 36j: + useLiveRefresh
import { UpgradePrompt } from "@/components/UpgradePrompt";
import { resolveEffectiveRole, canReadRegisterLog, canAddRegisterEntry, canEditProducts } from "@/lib/permissions"; // STEP 33b

// STEP 19d: same receipt number the POS prints (first 8 characters, upper case).
const receiptNo = (saleId?: string | null) => (saleId ? saleId.slice(0, 8).toUpperCase() : "");

// STEP 19e: the register is a statutory record, so its times are always shown
// in Lagos time (WAT), whatever time zone the computer is set to. Previously a
// PC set to a UK time zone printed winter entries one hour early.
function lagosDate(iso: string | Date): Date {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (t: string) => Number(parts.find((x) => x.type === t)?.value);
  return new Date(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
}

// STEP 31b: one missing date must never take the register down. A product
// saved without an expiry date reaches this page as "" (store.ts turns an
// empty expiry into ""), and format(new Date(""), …) throws "Invalid time
// value" — that blanked the whole page ("Something went wrong"). Every date on
// this page now goes through these checks: a missing or unreadable date shows
// "—" (or "No expiry") on screen, in the CSV and in the Inspection PDF.
const isValidDate = (v?: string | Date | null): v is string | Date =>
  v != null && v !== "" && !Number.isNaN(new Date(v).getTime());

const lagosFormat = (iso: string | Date | null | undefined, pattern: string): string =>
  isValidDate(iso) ? format(lagosDate(iso), pattern) : "—";

// STEP 31d: an entry sent through the API from the pharmacy's own till
// (POST /poison_register) may arrive up to 7 days after the sale. The
// register's date is the date of supply: the time of sale when the client
// sent it (soldAt), otherwise the time the entry was recorded (at). When the
// time of sale is known, the recorded time is shown underneath it.
type Timed = { at: string; soldAt?: string | null };
const supplyTime = (d: Timed): string => (isValidDate(d.soldAt) ? d.soldAt : d.at);
const hasSaleTime = (d: Timed): boolean => isValidDate(d.soldAt);
// Recorded time: just the clock time when it is the same Lagos day as the sale.
const recordedText = (d: Timed, otherDayPattern: string): string =>
  lagosFormat(d.at, lagosFormat(d.at, "yyyy-MM-dd") === lagosFormat(supplyTime(d), "yyyy-MM-dd") ? "HH:mm" : otherDayPattern);
// Receipt shown in the Sale column: PharmaGuard's own, or the pharmacy's own till's.
const saleText = (d: { saleId?: string | null; externalSaleRef?: string | null }): string =>
  d.saleId ? receiptNo(d.saleId) : d.externalSaleRef ? `${d.externalSaleRef} (own POS)` : "Not linked";
// STEP 31d: receipt numbers from the pharmacy's own till can be long and have
// no spaces, and the PDF would cut them at any letter. Break them only after
// "/", "-", "_" or "." (and only where they don't fit the Sale column).
// STEP 31d-fix: a piece without those marks (e.g. "202611191444") was still cut
// in a 17 mm column, so the column now widens as far as needed (see below).
const PDF_SALE_COL_MIN_MM = 17; // as before (Step 20f layout) when nothing needs more
const PDF_SALE_COL_MAX_MM = 22; // 12 digits in a row; wider squeezed other columns into cut words in the worst-case test
const CODE_PARTS = /[^/\-_.]+[/\-_.]*|[/\-_.]+/g;
function wrapCode(doc: jsPDF, text: string, maxWidthMm: number): string {
  const parts = text.match(CODE_PARTS) || [text];
  const lines: string[] = [];
  let cur = "";
  for (const part of parts) {
    if (cur && doc.getTextWidth(cur + part) > maxWidthMm) { lines.push(cur); cur = part; }
    else cur += part;
  }
  if (cur) lines.push(cur);
  return lines.join("\n");
}
const PDF_API_NOTE =
  'Entries marked "(own POS)" were sold at the pharmacy\'s own till and sent to PharmaGuard through the API: the date is the time of sale, ' +
  '"rec." is when PharmaGuard recorded the entry, and the Sale column shows that till\'s receipt number.';

// STEP 31f: the register tables scroll inside their own box, so both
// scrollbars are always on screen (before, the sideways scrollbar sat below
// the last entry). Column headings stay at the top while scrolling down and
// the Date column stays at the left while scrolling sideways. Short values
// (dates, batch, references, amounts) stay on one line instead of breaking
// into three or four. The PDF is not affected.
const SCROLL_BOX =
  "max-h-[65vh] overflow-auto rounded-b-lg [scrollbar-width:thin] [scrollbar-color:hsl(var(--muted-foreground)/0.5)_transparent]";
const TH =
  "sticky top-0 z-20 h-10 whitespace-nowrap bg-card px-3 text-[11px] font-semibold uppercase tracking-wide shadow-[inset_0_-1px_0_hsl(var(--border))]";
const TD = "px-3 py-2.5 align-top";
// Date column: stays at the left; same background as the row so text does not show through.
const STICKY_TH = "left-0 z-30 shadow-[inset_-1px_-1px_0_hsl(var(--border))]";
const STICKY_TD = "sticky left-0 z-10 bg-card group-hover:bg-muted shadow-[inset_-1px_0_0_hsl(var(--border))]";

// STEP 19e: the PDF's built-in font has no Naira sign (it printed "¦"), which
// also broke the column widths. The PDF prints "NGN 1,401.00" instead.
const pdfNGN = (n: number) =>
  "NGN " + (Number(n) || 0).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// STEP 37e-3: controlled drugs moved between the pharmacy's branches are lines
// of each branch's register: "Sent to" in the sending branch (from the moment
// the stock left; a cancelled transfer stays, marked as back in stock) and
// "Received from" in the receiving branch once received, with what arrived.
// A shortage shows on both lines. See useRegisterTransfers (store.ts).
const shortOf = (l: RegisterTransferLine): number =>
  l.status === "received" && l.qtyReceived !== null ? Math.max(0, l.qtySent - l.qtyReceived) : 0;
const transferStatusText = (l: RegisterTransferLine, datePattern: string): string =>
  l.status === "in_transit" ? "On the way"
    : l.status === "cancelled" ? `Cancelled${isValidDate(l.cancelledAt) ? `, back in stock ${lagosFormat(l.cancelledAt, datePattern)}` : ""}`
    : shortOf(l) > 0 ? `Received, ${shortOf(l)} short` : "Received";
// the reason that goes with the status: why it was short, or why it was cancelled
const transferWhy = (l: RegisterTransferLine): string =>
  l.status === "cancelled" ? (l.cancelReason || "") : shortOf(l) > 0 ? (l.receiveNote || "") : "";

// STEP 20f: an email used as a name (no spaces) is broken before "@" so it
// wraps cleanly in the PDF instead of splitting mid-word.
const pdfPerson = (s?: string | null) =>
  !s ? "—" : (s.includes("@") && !s.includes(" ") ? s.replace("@", "\n@") : s);

export default function Poisons() {
  const navigate = useNavigate();
  // STEP 37d-3b: each branch keeps its own Poisons Register. This page shows the
  // register and the controlled stock of the branch chosen at the top of the
  // screen, with that branch's premises and PCN licence; "All branches" (the
  // Owner) shows every branch's entries with a Branch column, and the
  // Inspection PDF is printed one branch at a time.
  const products = useBranchProducts();
  const dispenses = useBranchDispenses();
  const scope = useBranchScope();
  const prem = scope.premises;
  const transfers = useRegisterTransfers(); // STEP 37e-3
  const { branches } = useBranch(); // STEP 37e-3: the other branch's PCN licence on the PDF
  const settings = useStore((s) => s.settings);
  const withBranch = scope.multi || scope.showBranch; // the pharmacy has (or had) several branches
  const fileTag = scope.label ? "-" + scope.label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") : "";
  const user = useStore((s) => s.user);
  // STEP 20e: adding a missing register entry is a pharmacist's job. The
  // database also refuses a Cashier's entry without a pharmacist PIN, so the
  // form is shown to the Owner and Pharmacists only.
  const role = resolveEffectiveRole(user);
  const canAddMissingEntry = canAddRegisterEntry(role); // STEP 33b: rule now kept in permissions.ts
  // STEP 33b: the database shows register entries to the Owner and Pharmacists
  // only (they hold patients' names and phone numbers), so a Cashier's log came
  // back empty and the page wrongly said "No controlled dispensings recorded
  // yet" — and offered a CSV and an Inspection PDF of that empty log. A Cashier
  // now sees a plain notice instead, plus any entries saved on this device that
  // have not reached PharmaGuard yet (their own, so they can see them sync).
  // Exports and "Manage drugs" are for the Owner and Pharmacists.
  const canSeeLog = canReadRegisterLog(role);
  // STEP 37e-3: transfers between branches, for those who see the log
  const showTransfers = canSeeLog && transfers.wanted;
  const moves = showTransfers ? transfers.lines : [];
  const moveText = (l: RegisterTransferLine) => `${l.direction === "out" ? "Sent to" : "Received from"} ${scope.branchName(l.otherBranchId)}`;
  const licenceOf = (id: string) => {
    const b = branches.find((x) => x.id === id);
    return b?.premiseLicense || (b?.isMain ? settings.premiseLicense : "") || "";
  };
  // STEP 36j: an API client's products are managed by its own system through
  // the API (Inventory is view-only there), so no "Manage drugs" button
  const isApiClient = user?.isApiClient === true;
  const canManageDrugs = canEditProducts(role, isApiClient);
  const logEntries = canSeeLog ? dispenses : dispenses.filter((d) => d.syncStatus === "pending");
  const controlled = products.filter((p) => p.controlled);
  // STEP 31d: "on hand" lists archived controlled products only while they
  // still hold stock (labelled "archived"). The "Add missing register entry"
  // form still gets every controlled product (a past sale of an archived one
  // can still need its entry).
  const onHand = controlled.filter((p) => p.active !== false || p.quantity > 0);

  // Running balances per product (current quantity is already net of sales;
  // since Step 19 a register entry no longer changes stock by itself)
  const balances = useMemo(() => {
    const m = new Map<string, number>();
    controlled.forEach((p) => m.set(p.id, p.quantity));
    return m;
  }, [controlled]);

  const exportCsv = () => {
    const rows = [
      // STEP 31d: "Date" is the date of supply (time of sale when sent through
      // the API); "Recorded at" (new, last column) is when PharmaGuard recorded it.
      // STEP 37d-3b: + "Branch" (last column) when the pharmacy has several branches
      ["Date","Drug","Batch","Qty","Amount","Patient","Phone","Prescriber","Reg No","Rx Ref","Cashier","Sale receipt","Authorized by","Recorded at", ...(withBranch ? ["Branch"] : [])].join(","),
      ...dispenses.map((d) => [
        lagosFormat(supplyTime(d), "yyyy-MM-dd HH:mm"), d.productName, d.batch, d.quantity, d.amount, // STEP 31b/31d
        d.patientName, d.patientPhone || "", d.prescriber, d.prescriberRegNo || "", d.prescriptionRef, d.cashier,
        saleText(d), // STEP 31d
        d.authorizedByName || "",
        lagosFormat(d.at, "yyyy-MM-dd HH:mm"), // STEP 31d
        ...(withBranch ? [scope.branchName(d.branchId)] : []), // STEP 37d-3b
      ].map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")),
    ].join("\n");
    const blob = new Blob([rows], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `controlled-register${fileTag}-${format(lagosDate(new Date()), "yyyy-MM-dd")}.csv`; // STEP 37d-3b: + branch
    a.click();
  };

  // STEP 37e-3: the transfer lines in their own CSV (the dispensing log's CSV is unchanged)
  const exportTransfersCsv = () => {
    const rows = [
      ["Date", "Movement", "Other branch PCN licence", "Transfer", "Drug", "Batch", "Expiry", "Qty", "Qty sent", "Qty received", "Sent by", "Received by", "Status", "Reason / note", ...(scope.showBranch ? ["Branch"] : [])].join(","),
      ...moves.map((l) => [
        lagosFormat(l.at, "yyyy-MM-dd HH:mm"), moveText(l), licenceOf(l.otherBranchId), transferLabel(l.number), l.productName, l.batch || "", l.expiry || "",
        l.qty, l.qtySent, l.qtyReceived ?? "", l.sentByName || "", l.receivedByName || "",
        transferStatusText(l, "yyyy-MM-dd HH:mm"), transferWhy(l),
        ...(scope.showBranch ? [scope.branchName(l.branchId)] : []),
      ].map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")),
    ].join("\n");
    const blob = new Blob([rows], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `controlled-transfers${fileTag}-${format(lagosDate(new Date()), "yyyy-MM-dd")}.csv`;
    a.click();
  };

  const exportInspectionPdf = () => {
    // STEP 37d-3b: the register is kept per branch (each its own premises and licence)
    if (scope.multi && scope.all) {
      toast.error("Each branch keeps its own Poisons Register. Choose the branch at the top of the screen first, then print its Inspection PDF.", { duration: 8000 });
      return;
    }
    // STEP 37e-3: the register includes the controlled drugs moved between
    // branches, so it is not printed before they have been read
    if (showTransfers && !transfers.loaded) {
      toast.error(transfers.failed
        ? "The transfers between branches could not be loaded, so the register is not complete. Check the internet connection, press Refresh, then try again."
        : "The transfers between branches are still loading, so the register is not complete yet. Try again in a moment.", { duration: 8000 });
      void store.reloadTransfers();
      return;
    }
    // STEP 20f: landscape A4 (like the NAFDAC Disposal Inventory). The
    // dispensing log has 11 statutory columns; on an upright page long values
    // were split mid-word. Tested with 120 rows of long values: no splits.
    const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const br = scope.current ? 5 : 0; // STEP 37d-3b: room for the branch's name

    doc.setFontSize(16); doc.setFont("helvetica", "bold");
    doc.text(prem.name, pageW / 2, 16, { align: "center" });
    doc.setFontSize(9); doc.setFont("helvetica", "normal");
    if (scope.current) { doc.setFont("helvetica", "bold"); doc.text(`Branch: ${prem.branchName}`, pageW / 2, 22, { align: "center" }); doc.setFont("helvetica", "normal"); }
    doc.text(prem.address || "", pageW / 2, 22 + br, { align: "center" });
    // STEP 37e-4b: + the premises' Superintendent Pharmacist (PCN: the name is displayed in the premises)
    doc.text(`Tel: ${prem.phone || "—"}  ·  PCN Premise License: ${prem.premiseLicense || "—"}  ·  Superintendent Pharmacist: ${prem.pharmacistName || "—"}${prem.pharmacistRegNo ? ` (PCN Reg No ${prem.pharmacistRegNo})` : ""}`, pageW / 2, 27 + br, { align: "center" });

    doc.setFontSize(13); doc.setFont("helvetica", "bold");
    doc.text("POISONS REGISTER / CONTROLLED DRUGS LOG", pageW / 2, 36 + br, { align: "center" });
    doc.setFontSize(8); doc.setFont("helvetica", "normal");
    doc.text("Statutory record per Pharmacists Council of Nigeria (PCN) & NDLEA requirements", pageW / 2, 41 + br, { align: "center" });
    doc.text(`Generated: ${format(lagosDate(new Date()), "dd MMM yyyy HH:mm")} (Lagos time, WAT)  ·  Total entries: ${dispenses.length}${showTransfers ? `  ·  Transfer lines: ${moves.length}` : ""}  ·  Controlled SKUs: ${onHand.length}`, pageW / 2, 46 + br, { align: "center" }); // STEP 37e-3: + transfer lines

    // STEP 31c: the statutory dispensing log comes first (it is the register
    // itself), then the controlled stock on hand. Same two tables as before,
    // in the opposite order; the certification stays at the end.
    // STEP 31d: receipt numbers are measured in the table's font (7.5 pt, normal).
    doc.setFontSize(7.5); doc.setFont("helvetica", "normal");
    // STEP 31d-fix: Sale column = 17 mm as before, widened only as far as the
    // longest unbreakable piece of a till receipt number needs (max 22 mm).
    // 3 mm = the cell's padding (1.5 mm each side), 0.5 mm spare for rounding.
    const widestPiece = Math.max(0, ...dispenses
      .filter((d) => !d.saleId && d.externalSaleRef)
      .flatMap((d) => (d.externalSaleRef!.match(CODE_PARTS) || [d.externalSaleRef!]).map((part) => doc.getTextWidth(part))));
    const saleColMm = Math.min(PDF_SALE_COL_MAX_MM, Math.max(PDF_SALE_COL_MIN_MM, Math.ceil(widestPiece + 3 + 0.5)));
    const pdfSaleCell = (d: { saleId?: string | null; externalSaleRef?: string | null }) =>
      d.saleId ? receiptNo(d.saleId)
        : d.externalSaleRef ? `${wrapCode(doc, d.externalSaleRef, saleColMm - 3)}\n(own POS)`
        : "Not linked";
    const logRows = dispenses.map((d) => [
      // STEP 31b: "—" instead of failing the whole PDF if an entry's time is missing.
      // STEP 31d: date of supply (time of sale when sent through the API) + "rec." time.
      isValidDate(supplyTime(d))
        ? `${format(lagosDate(supplyTime(d)), "dd-MM-yy")}\n${format(lagosDate(supplyTime(d)), "HH:mm")}` +
          (hasSaleTime(d) ? `\nrec. ${recordedText(d, "dd-MM-yy HH:mm")}` : "")
        : "—",
      d.productName, d.batch, String(d.quantity),
      pdfNGN(d.amount), d.patientPhone ? `${d.patientName}\n${d.patientPhone}` : d.patientName,
      d.prescriber, d.prescriberRegNo || "—", d.prescriptionRef,
      pdfSaleCell(d), // STEP 31d: or the pharmacy's own till receipt
      pdfPerson(d.authorizedByName),
    ]);

    let y = 54 + br;
    doc.setFontSize(11); doc.setFont("helvetica", "bold");
    doc.text("1. Statutory dispensing log", 14, y); y += 2;
    autoTable(doc, {
      startY: y, styles: { fontSize: 7.5, cellPadding: 1.5, overflow: "linebreak" }, headStyles: { fillColor: [180, 50, 50] },
      rowPageBreak: "avoid", // STEP 31d: an entry is never split across two pages
      columnStyles: {
        0: { cellWidth: 17 },
        3: { cellWidth: 10, halign: "right" },
        4: { cellWidth: 25, halign: "right" },
        9: { cellWidth: saleColMm }, // STEP 31d-fix: 17 mm unless a till receipt number needs more
      },
      // STEP 20e: phone moved into the Patient cell (as on screen) to make room for "Authorized by".
      head: [["Date", "Drug", "Batch", "Qty", "Amount", "Patient / Phone", "Prescriber", "Reg No", "Rx Ref", "Sale", "Authorized by"]],
      body: dispenses.length === 0 ? [["—","—","—","—","—","—","—","—","—","—","—"]] : logRows, // STEP 31d: rows built above
    });
    y = (doc as any).lastAutoTable.finalY + 8;

    // STEP 31d: explain "(own POS)" and "rec." when the log has such entries.
    if (dispenses.some((d) => d.externalSaleRef || hasSaleTime(d))) {
      const note: string[] = doc.splitTextToSize(PDF_API_NOTE, pageW - 28);
      let ny = (doc as any).lastAutoTable.finalY + 5;
      if (ny + note.length * 3 > pageH - 14) { doc.addPage(); ny = 20; }
      doc.setFontSize(7); doc.setFont("helvetica", "normal");
      doc.text(note, 14, ny);
      y = ny + note.length * 3 + 6;
    }

    // STEP 37e-3: 2. controlled drugs moved between this branch and the others
    if (showTransfers) {
      if (y > pageH - 50) { doc.addPage(); y = 20; }
      doc.setFontSize(11); doc.setFont("helvetica", "bold");
      doc.text("2. Controlled drugs moved between branches", 14, y); y += 2;
      autoTable(doc, {
        startY: y, styles: { fontSize: 7.5, cellPadding: 1.5, overflow: "linebreak" }, headStyles: { fillColor: [180, 50, 50] },
        rowPageBreak: "avoid",
        columnStyles: {
          0: { cellWidth: 17 }, 1: { cellWidth: 16 }, 2: { cellWidth: 38 }, 4: { cellWidth: 22 }, 5: { cellWidth: 17 },
          6: { cellWidth: 10, halign: "right" }, 7: { cellWidth: 26 }, 8: { cellWidth: 26 }, 9: { cellWidth: 36 },
        },
        head: [["Date", "Transfer", "Sent to / Received from", "Drug", "Batch", "Expiry", "Qty", "Sent by", "Received by", "Status"]],
        body: moves.length === 0 ? [["—", "—", "No controlled drugs moved between branches", "—", "—", "—", "—", "—", "—", "—"]] :
          moves.map((l) => {
            const why = transferWhy(l);
            const other = licenceOf(l.otherBranchId);
            return [
              isValidDate(l.at) ? `${format(lagosDate(l.at), "dd-MM-yy")}\n${format(lagosDate(l.at), "HH:mm")}` : "—",
              transferLabel(l.number),
              `${moveText(l)}${other ? `\nPCN: ${other}` : ""}`,
              l.productName, l.batch || "—", l.expiry || "No expiry",
              l.direction === "in" && l.qtyReceived !== l.qtySent ? `${l.qty}\nof ${l.qtySent}` : String(l.qty),
              pdfPerson(l.sentByName), l.status === "cancelled" ? `Cancelled by\n${pdfPerson(l.cancelledByName)}` : pdfPerson(l.receivedByName),
              `${transferStatusText(l, "dd-MM-yy")}${why ? `\n${why}` : ""}`,
            ];
          }),
      });
      y = (doc as any).lastAutoTable.finalY + 8;
    }

    if (y > pageH - 50) { doc.addPage(); y = 20; }
    doc.setFontSize(11); doc.setFont("helvetica", "bold");
    doc.text(`${showTransfers ? 3 : 2}. Controlled substances on hand`, 14, y); y += 2; // STEP 37e-3: 3 after the transfers
    autoTable(doc, {
      startY: y, styles: { fontSize: 8 }, headStyles: { fillColor: [180, 50, 50] },
      rowPageBreak: "avoid", // STEP 31d
      head: [["Drug", "NAFDAC", "Batch", "Balance", "Reorder", "Expiry"]],
      body: onHand.length === 0 ? [["—", "—", "—", "—", "—", "—"]] :
        // STEP 31b: say so when a controlled product has no expiry date (was an empty cell).
        // STEP 31d: archived products (listed only while they hold stock) are labelled.
        onHand.map((p) => [p.active === false ? `${p.name} (archived)` : p.name, p.nafdac, p.batch, String(p.quantity), String(p.reorderLevel), p.expiry || "No expiry"]),
    });
    y = (doc as any).lastAutoTable.finalY + 14;

    if (y > pageH - 35) { doc.addPage(); y = 30; }
    doc.setFontSize(9); doc.setFont("helvetica", "normal");
    doc.text(showTransfers // STEP 37e-3
      ? "Certified true record of controlled drugs dispensed at, and moved to and from, the above premise."
      : "Certified true record of controlled drugs dispensed at the above premise.", 14, y); y += 14;
    // STEP 37e-4b: the branch's Superintendent Pharmacist and PCN number when known (Settings → Branches)
    doc.text(`Superintendent Pharmacist: ${prem.pharmacistName || "_______________________________"}`, 14, y); y += 8;
    doc.text(`PCN Reg No: ${prem.pharmacistRegNo || "_______________________"}   Signature: _______________________   Date: ____________`, 14, y);

    const pages = doc.getNumberOfPages();
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i);
      doc.setFontSize(7); doc.setTextColor(120);
      doc.text(`${prem.name}${scope.current ? ` (${prem.branchName})` : ""} — Poisons Register — Page ${i} of ${pages}`, pageW / 2, pageH - 8, { align: "center" });
    }
    doc.save(`poisons-register${fileTag}-${format(lagosDate(new Date()), "yyyy-MM-dd")}.pdf`); // STEP 37d-3b: + branch
    toast.success("Inspection-ready PDF generated");
  };




  const plan = usePlan();
  // STEP 36j: entries sent through the API appear without reloading the page
  const live = useLiveRefresh("register", plan.canPoisonsRegister && canSeeLog);
  if (!plan.canPoisonsRegister) return <div className="p-6"><UpgradePrompt feature="Poisons Register" requiredPlan="basic" description="NAFDAC-compliant controlled drug dispensing log with pharmacist PIN authorization." /></div>;
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-destructive/10 text-destructive">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Poisons / Controlled Register</h1>
            <p className="text-sm text-muted-foreground">Statutory record per Pharmacists Council of Nigeria & NDLEA requirements</p>
            {/* STEP 37d-3b: the branch's premises and PCN licence; "All branches" lists every branch's entries */}
            {scope.multi && scope.all ? (
              <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                <Building2 className="h-3.5 w-3.5 shrink-0" /> All branches · each branch keeps its own register — choose one at the top to print its Inspection PDF
              </p>
            ) : (
              <p className="mt-1 text-xs text-muted-foreground">
                Premise: <span className="font-medium">{prem.name}{scope.current ? ` — ${prem.branchName}` : ""}</span> · License: {prem.premiseLicense || "—"}
              </p>
            )}
            {/* STEP 37e-4b: the premises' Superintendent Pharmacist (Settings → Branches) */}
            {!(scope.multi && scope.all) && (
              <p className="text-xs text-muted-foreground">
                Superintendent Pharmacist: <span className="font-medium">{prem.pharmacistName || "—"}</span>{prem.pharmacistRegNo ? ` · PCN Reg No ${prem.pharmacistRegNo}` : ""}
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center lg:shrink-0">
          {(canManageDrugs || canSeeLog) && ( /* STEP 33b */
            <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 p-1.5">
              {canManageDrugs && (
                <Button variant="ghost" size="sm" onClick={() => navigate("/inventory?filter=controlled")}>
                  <PackagePlus className="mr-1.5 h-4 w-4" />Manage drugs
                </Button>
              )}
              {canSeeLog && <Button variant="ghost" size="sm" onClick={exportCsv}><FileDown className="mr-1.5 h-4 w-4" />Export CSV</Button>}
              {canSeeLog && <Button variant="ghost" size="sm" onClick={exportInspectionPdf}><ShieldCheck className="mr-1.5 h-4 w-4" />Inspection PDF</Button>}
            </div>
          )}
          {canAddMissingEntry && <DispenseDialog products={controlled} />}
        </div>
      </div>

      {/* STEP 31c: the statutory dispensing log (the register itself) comes first; stock on hand follows. */}
      <Card className="shadow-card">
        {/* STEP 36j: when the log was last brought up to date, and a Refresh button */}
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-3">
          <CardTitle className="text-base">Statutory dispensing log{canSeeLog ? ` (${dispenses.length})` : ""} <span className="text-xs font-normal text-muted-foreground">· times in Lagos time (WAT)</span></CardTitle>
          {canSeeLog && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              {live.lastUpdated && <span title="The log updates by itself every 30 seconds while this page is open">Updated {lagosFormat(live.lastUpdated, "HH:mm")}</span>}
              <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => { void live.refreshNow(); }} disabled={live.refreshing}>
                <RefreshCw className={`mr-1 h-3.5 w-3.5 ${live.refreshing ? "animate-spin" : ""}`} />{live.refreshing ? "Refreshing…" : "Refresh"}
              </Button>
            </div>
          )}
        </CardHeader>
        <CardContent className="p-0">
          {/* STEP 33b: what a Cashier sees instead of the log (see canSeeLog). */}
          {!canSeeLog && (
            <div className="flex items-start gap-3 border-t px-6 py-5 text-sm">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
              <div className="space-y-1">
                <p className="font-medium">Only the Owner and Pharmacists can see the dispensing log.</p>
                <p className="text-muted-foreground">It holds patients' names and phone numbers. Controlled sales you make at the Sales Counter are still recorded in it, with a pharmacist's PIN.</p>
                {logEntries.length > 0 && (
                  <p className="pt-2 text-muted-foreground">Entries saved on this device that have not reached PharmaGuard yet ({logEntries.length}):</p>
                )}
              </div>
            </div>
          )}
          {/* STEP 31f: own scroll box (see SCROLL_BOX); the extra wrapper div is no longer needed. */}
          {(canSeeLog || logEntries.length > 0) && ( /* STEP 33b */
          <Table containerClassName={SCROLL_BOX}>
            <TableHeader><TableRow className="hover:bg-transparent">
              <TableHead className={`${TH} ${STICKY_TH}`}>Date</TableHead>
              {scope.showBranch && <TableHead className={TH}>Branch</TableHead> /* STEP 37d-3b */}
              <TableHead className={TH}>Drug</TableHead>
              <TableHead className={TH}>Batch</TableHead>
              <TableHead className={`${TH} text-right`}>Qty</TableHead>
              <TableHead className={`${TH} text-right`}>Amount</TableHead>
              <TableHead className={TH}>Patient</TableHead>
              <TableHead className={TH}>Prescriber</TableHead>
              <TableHead className={TH}>Rx Ref</TableHead>
              <TableHead className={TH}>Cashier</TableHead>
              <TableHead className={TH}>Sale</TableHead>
              <TableHead className={TH}>Authorized by</TableHead>
              <TableHead className={TH}>Status</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {logEntries.length === 0 && <TableRow><TableCell colSpan={12 + (scope.showBranch ? 1 : 0)} className="py-8 text-center text-sm text-muted-foreground">No controlled dispensings recorded yet</TableCell></TableRow>}
              {logEntries.map((d) => ( /* STEP 33b: all entries, or a Cashier's unsent ones */
                <TableRow key={d.id} className="group hover:bg-muted">
                  <TableCell className={`${TD} ${STICKY_TD} whitespace-nowrap text-xs`}>
                    {/* STEP 31d: date of supply — the time of sale for entries sent from the pharmacy's own till. */}
                    {/* STEP 31f: date and time on two lines (was "19 Nov / 2026 / 15:34"). */}
                    {isValidDate(supplyTime(d)) ? (
                      <>
                        <div className="font-medium">{lagosFormat(supplyTime(d), "dd MMM yyyy")}</div>
                        <div className="text-muted-foreground">{lagosFormat(supplyTime(d), "HH:mm")}</div>
                      </>
                    ) : "—"}
                    {hasSaleTime(d) && (
                      <div className="mt-0.5 text-[11px] text-muted-foreground" title="When PharmaGuard recorded this entry. The date above is the time of sale at the pharmacy's own till (sent through the API).">
                        recorded {recordedText(d, "dd MMM yyyy HH:mm")}
                      </div>
                    )}
                  </TableCell>
                  {scope.showBranch && <TableCell className={`${TD} whitespace-nowrap text-xs`}>{scope.branchName(d.branchId)}</TableCell> /* STEP 37d-3b */}
                  {/* STEP 31f: plain red text instead of an oval around long names. */}
                  <TableCell className={`${TD} text-sm font-medium text-destructive`}><div className="min-w-[11rem] max-w-[16rem]">{d.productName}</div></TableCell>
                  <TableCell className={`${TD} whitespace-nowrap font-mono text-xs`}>{d.batch}</TableCell>
                  <TableCell className={`${TD} whitespace-nowrap text-right font-medium`}>{d.quantity}</TableCell>
                  <TableCell className={`${TD} whitespace-nowrap text-right`}>{NGN(d.amount)}</TableCell>
                  <TableCell className={`${TD} text-xs`}><div className="min-w-[9rem] font-medium">{d.patientName}</div><div className="whitespace-nowrap text-muted-foreground">{d.patientPhone}</div></TableCell>
                  <TableCell className={`${TD} text-xs`}><div className="min-w-[9rem]">{d.prescriber}</div><div className="whitespace-nowrap text-muted-foreground">{d.prescriberRegNo}</div></TableCell>
                  <TableCell className={`${TD} whitespace-nowrap font-mono text-xs`}>{d.prescriptionRef}</TableCell>
                  <TableCell className={`${TD} whitespace-nowrap text-xs`}>{d.cashier}</TableCell>
                  <TableCell className={`${TD} whitespace-nowrap text-xs`}>
                    {/* STEP 19d: the sale this entry belongs to (POS receipt number). */}
                    {d.saleId
                      ? <span className="font-mono">#{receiptNo(d.saleId)}</span>
                      : d.externalSaleRef
                      // STEP 31d: sold at the pharmacy's own till; its receipt number came through the API.
                      ? <span title="Receipt number from the pharmacy's own till (sent through the API)"><span className="font-mono">{d.externalSaleRef}</span><div className="text-muted-foreground">own POS receipt</div></span>
                      : <span className="text-muted-foreground" title="Recorded before register entries were linked to sales">Not linked</span>}
                  </TableCell>
                  <TableCell className={`${TD} whitespace-nowrap text-xs`}>
                    {/* STEP 20e: the pharmacist who authorized the entry (PIN for Cashier sales). */}
                    {d.authorizedByName
                      ? d.authorizedByName
                      : <span className="text-muted-foreground" title="Recorded before pharmacist authorization was stored">—</span>}
                  </TableCell>
                  <TableCell className={`${TD} whitespace-nowrap text-xs`}>
                    {/* COMPLIANCE FIX: surfaces sync status on the register itself so a
                        pharmacist can see at a glance whether an entry recorded while
                        offline has actually reached the cloud yet — same visibility
                        Sales History already has for pending sales. */}
                    {d.syncStatus === "pending" && d.syncError
                      ? <Badge variant="outline" className="border-destructive text-destructive" title={d.syncError}>Needs attention</Badge>
                      : d.syncStatus === "pending"
                      ? <Badge variant="outline" className="border-warning text-warning">Syncing…</Badge>
                      : <Badge variant="outline" className="border-success text-success">Synced</Badge>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          )}
        </CardContent>
      </Card>

      {/* STEP 37e-3: controlled drugs moved between branches (see shortOf above) */}
      {showTransfers && (
        <Card className="shadow-card">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-3">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2 text-base">
                <ArrowLeftRight className="h-4 w-4 text-muted-foreground" />
                Controlled drugs moved between branches{transfers.loaded ? ` (${moves.length})` : ""}
              </CardTitle>
              <p className="text-xs text-muted-foreground">
                {scope.current ? "Sent from this branch, and received into it." : "Each line is in the register of the branch shown in the Branch column."} Times in Lagos time (WAT).
              </p>
            </div>
            {transfers.loaded && moves.length > 0 && (
              <Button variant="ghost" size="sm" onClick={exportTransfersCsv}><FileDown className="mr-1.5 h-4 w-4" />Export CSV</Button>
            )}
          </CardHeader>
          <CardContent className="p-0">
            {transfers.onTheWay > 0 && (
              <div className="flex items-start gap-2 border-t bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
                <Truck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  {transfers.onTheWay === 1 ? "1 transfer with controlled drugs is" : `${transfers.onTheWay} transfers with controlled drugs are`} on the way
                  {scope.current ? " to this branch" : ""}. {scope.current
                    ? `${transfers.onTheWay === 1 ? "It is" : "They are"} added here when received (Transfers page).`
                    : `${transfers.onTheWay === 1 ? "It is" : "Each is"} added to the receiving branch's register when received (Transfers page).`}
                </span>
              </div>
            )}
            <Table containerClassName={SCROLL_BOX}>
              <TableHeader><TableRow className="hover:bg-transparent">
                <TableHead className={`${TH} ${STICKY_TH}`}>Date</TableHead>
                {scope.showBranch && <TableHead className={TH}>Branch</TableHead>}
                <TableHead className={TH}>Sent to / Received from</TableHead>
                <TableHead className={TH}>Drug</TableHead>
                <TableHead className={TH}>Batch</TableHead>
                <TableHead className={`${TH} text-right`}>Qty</TableHead>
                <TableHead className={TH}>Sent by / Received by</TableHead>
                <TableHead className={TH}>Status</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {(!transfers.loaded || moves.length === 0) && (
                  <TableRow><TableCell colSpan={7 + (scope.showBranch ? 1 : 0)} className="py-8 text-center text-sm text-muted-foreground">
                    {!transfers.loaded
                      ? (transfers.failed ? "Could not load the transfers between branches. Check the internet connection and press Refresh." : "Loading the transfers between branches…")
                      : "No controlled drugs have been moved between branches yet"}
                  </TableCell></TableRow>
                )}
                {transfers.loaded && moves.map((l) => {
                  const short = shortOf(l);
                  const why = transferWhy(l);
                  return (
                    <TableRow key={l.key} className="group hover:bg-muted">
                      <TableCell className={`${TD} ${STICKY_TD} whitespace-nowrap text-xs`}>
                        {isValidDate(l.at) ? (
                          <>
                            <div className="font-medium">{lagosFormat(l.at, "dd MMM yyyy")}</div>
                            <div className="text-muted-foreground">{lagosFormat(l.at, "HH:mm")}</div>
                          </>
                        ) : "—"}
                      </TableCell>
                      {scope.showBranch && <TableCell className={`${TD} whitespace-nowrap text-xs`}>{scope.branchName(l.branchId)}</TableCell>}
                      <TableCell className={`${TD} text-xs`}>
                        <div className="min-w-[8.5rem]">
                          <div className="font-medium">{l.direction === "out" ? "Sent to" : "Received from"}</div>
                          <div>{scope.branchName(l.otherBranchId)}</div>
                          <div className="font-mono text-[11px] text-muted-foreground">{transferLabel(l.number)}</div>
                        </div>
                      </TableCell>
                      <TableCell className={`${TD} text-sm font-medium text-destructive`}><div className="min-w-[9rem] max-w-[15rem]">{l.productName}</div></TableCell>
                      <TableCell className={`${TD} whitespace-nowrap font-mono text-xs`}>{l.batch || "—"}</TableCell>
                      <TableCell className={`${TD} whitespace-nowrap text-right`}>
                        <span className="font-medium">{l.qty}</span>
                        {l.direction === "in" && l.qtyReceived !== l.qtySent && <div className="text-[11px] text-muted-foreground">of {l.qtySent} sent</div>}
                      </TableCell>
                      <TableCell className={`${TD} text-xs`}>
                        <div className="min-w-[9rem]">
                          <div><span className="text-muted-foreground">Sent: </span>{l.sentByName || "—"}</div>
                          {l.status === "received" && <div><span className="text-muted-foreground">Received: </span>{l.receivedByName || "—"}</div>}
                          {l.status === "cancelled" && <div className="text-muted-foreground">Cancelled: {l.cancelledByName || "—"}</div>}
                        </div>
                      </TableCell>
                      <TableCell className={`${TD} text-xs`}>
                        <div className="min-w-[9rem]">
                          {l.status === "in_transit"
                            ? <Badge variant="outline" className="border-warning text-warning">On the way</Badge>
                            : l.status === "cancelled"
                            ? <>
                                <Badge variant="outline" className="text-muted-foreground">Cancelled</Badge>
                                {isValidDate(l.cancelledAt) && <div className="mt-1 text-[11px] text-muted-foreground">Back in stock {lagosFormat(l.cancelledAt, "dd MMM yyyy HH:mm")}</div>}
                              </>
                            : short > 0
                            ? <Badge variant="outline" className="border-destructive text-destructive">{transferStatusText(l, "dd MMM")}</Badge>
                            : <Badge variant="outline" className="border-success text-success">Received</Badge>}
                          {why && <div className="mt-1 max-w-[14rem] text-[11px] text-muted-foreground">{why}</div>}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Card className="shadow-card border-l-4 border-l-destructive">
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Controlled substances on hand — running balance ({onHand.length})</CardTitle>
          {/* STEP 36j: register entries do not change stock (since Step 19); for an
              API client the stock is kept by its own system, which updates it through
              the API, and a sale at PharmaGuard's Sales Counter also reduces it */}
          {isApiClient && (
            <p className="text-xs text-muted-foreground">These balances go down when you sell at PharmaGuard's Sales Counter, and change when your own system updates its stock through the API. A register entry sent through the API does not change them.</p>
          )}
        </CardHeader>
        <CardContent className="p-0">
          {/* STEP 31f: same scroll box and fixed headings as the log. */}
          <Table containerClassName={SCROLL_BOX}>
            <TableHeader><TableRow className="hover:bg-transparent">
              <TableHead className={TH}>Drug</TableHead><TableHead className={TH}>NAFDAC</TableHead><TableHead className={TH}>Batch</TableHead>
              <TableHead className={`${TH} text-right`}>Balance</TableHead><TableHead className={`${TH} text-right`}>Reorder Lvl</TableHead><TableHead className={TH}>Expiry</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {/* STEP 31d: archived products only while they hold stock (see onHand). */}
              {onHand.length === 0 && <TableRow><TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">No controlled substances on file</TableCell></TableRow>}
              {onHand.map((p) => {
                const bal = balances.get(p.id) ?? 0;
                const low = bal <= p.reorderLevel;
                return (
                  <TableRow key={p.id} className={low ? "bg-destructive/5" : ""}>
                    <TableCell className={`${TD} font-medium`}>
                      <div className="min-w-[12rem]">
                        {p.name} <span className="text-xs text-muted-foreground">{p.packSize}</span>
                        {p.active === false && <span className="ml-1 text-xs text-muted-foreground">(archived)</span> /* STEP 31d */}
                      </div>
                    </TableCell>
                    <TableCell className={`${TD} whitespace-nowrap text-xs`}>{p.nafdac}</TableCell>
                    <TableCell className={`${TD} whitespace-nowrap font-mono text-xs`}>{p.batch}</TableCell>
                    <TableCell className={`${TD} whitespace-nowrap text-right`}>
                      <span className={`font-bold ${low ? "text-destructive" : ""}`}>{bal}</span>
                    </TableCell>
                    <TableCell className={`${TD} whitespace-nowrap text-right text-xs`}>{p.reorderLevel}</TableCell>
                    <TableCell className={`${TD} whitespace-nowrap text-xs`}>
                      {/* STEP 31b: this line crashed the page for a product with no expiry date. */}
                      {isValidDate(p.expiry)
                        ? format(new Date(p.expiry), "dd MMM yyyy")
                        : <span className="text-warning" title="No expiry date on file — add it in Inventory">No expiry</span>}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

// STEP 19d: "Add missing register entry". A register entry is a RECORD of a
// controlled sale. Dispensing itself happens at the Sales Counter (POS), which
// records the entry at the same time. This form is only for a controlled sale
// whose register entry is missing (e.g. it failed to save) — the pharmacist
// picks that sale, and the entry is linked to it. It never changes stock.
type OpenLine = {
  key: string;
  saleId: string;
  branchId: string | null; // STEP 37d-3b: the sale's branch (the entry goes in its register)
  createdAt: string;
  productId: string;
  name: string;
  price: number;
  sold: number;
  recorded: number;
  remaining: number;
  salePending: boolean;
};

const UNLINKED_MATCH_MS = 10 * 60 * 1000;

function DispenseDialog({ products }: { products: ReturnType<typeof useStore<any>> }) {
  const list = products as Array<{ id: string; name: string; batch: string; sellingPrice: number; quantity: number }>;
  // STEP 37d-3b: the sales and entries of the branch shown ("All branches": every branch)
  const sales = useBranchSales();
  const dispenses = useBranchDispenses();
  const scope = useBranchScope();
  const [open, setOpen] = useState(false);
  const [lineKey, setLineKey] = useState("");
  const [qty, setQty] = useState(1);
  const [patientName, setPatientName] = useState("");
  const [patientPhone, setPatientPhone] = useState("");
  const [prescriber, setPrescriber] = useState("");
  const [prescriberRegNo, setPrescriberRegNo] = useState("");
  const [prescriptionRef, setPrescriptionRef] = useState("");
  // COMPLIANCE FIX: guards against double-submitting a dispense (e.g. an
  // impatient double-click while the write is in flight), same pattern
  // POS.tsx already uses for sales.
  const [submitting, setSubmitting] = useState(false);

  // Controlled sale lines (last 90 days loaded) that still have units without
  // a register entry. Linked entries count against their own sale. Older
  // entries (before Step 19, not linked) are matched to the nearest sale of
  // the same product within 10 minutes — the same rule Step 19a used — so
  // they are not shown as "missing" and recorded twice.
  const openLines = useMemo<OpenLine[]>(() => {
    const controlledIds = new Set(list.map((p) => p.id));
    const lines = new Map<string, OpenLine>();
    for (const s of sales) {
      for (const it of s.items) {
        if (!controlledIds.has(it.productId)) continue;
        const key = `${s.id}|${it.productId}`;
        const existing = lines.get(key);
        if (existing) {
          existing.sold += it.qty;
        } else {
          lines.set(key, {
            key, saleId: s.id, branchId: s.branchId ?? null, createdAt: s.createdAt, productId: it.productId, name: it.name,
            price: Number(it.price) || 0, sold: it.qty, recorded: 0, remaining: 0,
            salePending: s.syncStatus === "pending",
          });
        }
      }
    }
    // Pass 1: entries linked to their sale.
    for (const d of dispenses) {
      if (!d.saleId) continue;
      const line = lines.get(`${d.saleId}|${d.productId}`);
      if (line) line.recorded += d.quantity;
    }
    // Pass 2: older entries without a link — nearest matching sale.
    for (const d of dispenses) {
      // STEP 31d: an entry from the pharmacy's own till (API) has no PharmaGuard sale — never match it to one.
      if (d.saleId || d.externalSaleRef) continue;
      const t = new Date(d.at).getTime();
      let best: OpenLine | undefined;
      let bestGap = Infinity;
      for (const line of lines.values()) {
        if (line.productId !== d.productId) continue;
        const gap = Math.abs(new Date(line.createdAt).getTime() - t);
        if (gap <= UNLINKED_MATCH_MS && gap < bestGap && line.recorded < line.sold) { best = line; bestGap = gap; }
      }
      if (best) best.recorded += d.quantity;
    }
    return [...lines.values()]
      .map((l) => ({ ...l, remaining: l.sold - l.recorded }))
      .filter((l) => l.remaining > 0)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [sales, dispenses, list]);

  const line = openLines.find((l) => l.key === lineKey);
  const product = line ? list.find((p) => p.id === line.productId) : undefined;
  const amount = (line?.price || 0) * qty;

  const reset = () => {
    setLineKey(""); setQty(1); setPatientName(""); setPatientPhone("");
    setPrescriber(""); setPrescriberRegNo(""); setPrescriptionRef("");
  };

  const chooseLine = (key: string) => {
    setLineKey(key);
    const l = openLines.find((x) => x.key === key);
    setQty(l ? l.remaining : 1);
  };

  // COMPLIANCE FIX (kept): awaits the save, tells the pharmacist honestly when
  // it was queued offline, and leaves the form open with its data intact on a
  // genuine failure so nothing has to be re-typed from memory.
  const submit = async () => {
    if (submitting) return;
    if (!line) { toast.error("Select the sale this entry belongs to"); return; }
    if (!product) { toast.error("This drug is no longer marked as controlled in Inventory"); return; }
    if (!(product.batch || "").trim()) { toast.error(`Add a batch number for ${product.name} in Inventory first — the Poisons Register requires it`); return; }
    if (!patientName.trim()) { toast.error("Patient name required"); return; }
    if (!prescriber.trim()) { toast.error("Prescriber name required"); return; }
    if (!prescriberRegNo.trim()) { toast.error("MDCN / Reg No required"); return; }
    if (!prescriptionRef.trim()) { toast.error("Prescription reference required"); return; }
    if (!Number.isInteger(qty) || qty <= 0 || qty > line.remaining) {
      toast.error(`Quantity must be between 1 and ${line.remaining} (units sold on this sale without a register entry)`);
      return;
    }

    setSubmitting(true);
    try {
      const result = await store.recordControlledDispense({
        saleId: line.saleId,
        productId: product.id, productName: product.name, batch: product.batch,
        quantity: qty, amount, patientName: patientName.trim(), patientPhone: patientPhone.trim(),
        prescriber: prescriber.trim(), prescriberRegNo: prescriberRegNo.trim(), prescriptionRef: prescriptionRef.trim(),
        branchId: line.branchId, // STEP 37d-3b: the sale's branch (the database checks it too)
      });

      if (!result.ok) {
        // Real (non-network) rejection — store.ts already showed the reason.
        // Leave the form open with the entries intact.
        return;
      }

      if (result.offline) {
        toast.info("Register entry saved on this device — it will sync automatically once its sale and the connection are available.", { duration: 10000 });
      } else {
        toast.success("Missing register entry added and linked to its sale");
      }
      reset(); setOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) reset(); }}>
      <DialogTrigger asChild>
        <Button size="sm" className="bg-destructive hover:bg-destructive/90 text-destructive-foreground">
          <ClipboardPlus className="mr-1.5 h-4 w-4" />Add missing register entry
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-xl">
        <DialogHeader><DialogTitle>Add missing register entry</DialogTitle></DialogHeader>
        <p className="text-xs text-muted-foreground">
          Use this only for a controlled drug already sold at the Sales Counter whose register entry is missing.
          To dispense a controlled drug, sell it at the Sales Counter — the register entry is recorded there.
          Stock is not changed here (the sale already reduced it).
        </p>
        {openLines.length === 0 ? (
          <div className="rounded-md border bg-muted/30 p-4 text-sm">
            Every controlled sale from the last 90 days{scope.current && scope.multi ? ` in ${scope.current.name}` : ""} already has its register entry. Nothing is missing.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
            <div className="md:col-span-2">
              <Label>Sale *</Label>
              <Select value={lineKey} onValueChange={chooseLine}>
                <SelectTrigger><SelectValue placeholder="Select the sale this entry belongs to" /></SelectTrigger>
                <SelectContent>
                  {openLines.map((l) => (
                    <SelectItem key={l.key} value={l.key}>
                      {lagosFormat(l.createdAt, "dd MMM yyyy HH:mm") /* STEP 31b */} · #{receiptNo(l.saleId)}{scope.showBranch ? ` · ${scope.branchName(l.branchId)}` : "" /* STEP 37d-3b */} · {l.name} — {l.remaining} of {l.sold} without entry{l.salePending ? " (sale not synced yet)" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="mt-1 text-xs text-muted-foreground">
                Older entries made before sale linking are matched to their sale by drug and time (within 10 minutes).
              </p>
            </div>
            <div>
              <Label>Batch</Label>
              <Input value={product?.batch || ""} disabled placeholder="—" />
            </div>
            <div>
              <Label>Quantity *</Label>
              <Input type="number" min={1} max={line?.remaining ?? 1} value={qty}
                onChange={(e) => setQty(parseInt(e.target.value) || 1)} disabled={!line} />
            </div>
            <div>
              <Label>Amount (as sold)</Label>
              <Input value={NGN(amount)} disabled />
            </div>
            <div>
              <Label>Patient name *</Label>
              <Input value={patientName} onChange={(e) => setPatientName(e.target.value)} />
            </div>
            <div>
              <Label>Patient phone</Label>
              <Input value={patientPhone} onChange={(e) => setPatientPhone(e.target.value)} />
            </div>
            <div>
              <Label>Prescriber (Doctor) *</Label>
              <Input value={prescriber} onChange={(e) => setPrescriber(e.target.value)} />
            </div>
            <div>
              <Label>MDCN / Reg No *</Label>
              <Input value={prescriberRegNo} onChange={(e) => setPrescriberRegNo(e.target.value)} />
            </div>
            <div className="md:col-span-2">
              <Label>Prescription Ref *</Label>
              <Input value={prescriptionRef} onChange={(e) => setPrescriptionRef(e.target.value)} placeholder="e.g. RX-2026-00123" />
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={submitting}>Cancel</Button>
          {openLines.length > 0 && (
            <Button onClick={submit} disabled={submitting || !line} className="bg-destructive hover:bg-destructive/90">
              {submitting ? "Saving…" : "Add register entry"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
