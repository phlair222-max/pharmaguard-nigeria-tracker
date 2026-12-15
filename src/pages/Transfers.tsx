// STEP 37e-2: Stock Transfers — moving stock from one branch to another.
// A transfer is SENT (the stock leaves the sending branch at once and is "on
// the way"), then RECEIVED (the receiving branch enters what arrived; that goes
// into its stock) or CANCELLED (everything goes back to the sending branch).
// The Owner can do all of it in every branch; a Pharmacist only in the
// branches they work in; Cashiers do not see this page. The database
// (Step 37e-1) checks all of this again and records each in the Audit Trail.
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ArrowRight, ArrowLeftRight, Plus, X, Truck, PackageCheck, Ban, FileText, RefreshCw, Search, ShieldAlert, Loader2, Building2 } from "lucide-react";
import { toast } from "sonner";
import { format } from "date-fns";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { store, useStore, useBranch, useTransfers, branchView, transferLabel, type StockTransfer, type Branch, type Product, type BranchStock } from "@/lib/store";
import { num } from "@/lib/format";
import { cn } from "@/lib/utils";

type Filter = "in_transit" | "received" | "cancelled" | "all";
const FILTERS: { key: Filter; label: string }[] = [
  { key: "in_transit", label: "On the way" },
  { key: "received", label: "Received" },
  { key: "cancelled", label: "Cancelled" },
  { key: "all", label: "All" },
];
const MAX_LINES = 500;

const when = (iso?: string) => {
  if (!iso) return "—";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "—" : format(d, "dd MMM yyyy, HH:mm");
};
const units = (n: number) => `${num(n)} unit${n === 1 ? "" : "s"}`;
const sentUnits = (t: StockTransfer) => t.items.reduce((a, i) => a + i.qtySent, 0);
const receivedUnits = (t: StockTransfer) => t.items.reduce((a, i) => a + (i.qtyReceived ?? 0), 0);
const shortUnits = (t: StockTransfer) => (t.status === "received" ? sentUnits(t) - receivedUnits(t) : 0);

function StatusBadge({ t }: { t: StockTransfer }) {
  if (t.status === "in_transit") return <Badge variant="outline" className="whitespace-nowrap border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300">On the way</Badge>;
  if (t.status === "cancelled") return <Badge variant="outline" className="whitespace-nowrap text-muted-foreground">Cancelled</Badge>;
  const short = shortUnits(t);
  return short > 0
    ? <Badge variant="outline" className="whitespace-nowrap border-destructive/50 bg-destructive/10 text-destructive">Received · {num(short)} short</Badge>
    : <Badge variant="outline" className="whitespace-nowrap border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">Received</Badge>;
}

// The transfer note: printed and sent with the goods, signed on both sides.
function transferNotePdf(t: StockTransfer, from: Branch | undefined, to: Branch | undefined, pharmacy: string) {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const W = doc.internal.pageSize.getWidth();
  doc.setFont("helvetica", "bold"); doc.setFontSize(15);
  doc.text(pharmacy || "PharmaGuard NG", W / 2, 16, { align: "center" });
  doc.setFontSize(12);
  doc.text(`STOCK TRANSFER NOTE  ${transferLabel(t.number)}`, W / 2, 24, { align: "center" });
  doc.setFont("helvetica", "normal"); doc.setFontSize(8.5);
  const status = t.status === "in_transit" ? "On the way" : t.status === "cancelled" ? "Cancelled" : "Received";
  doc.text(`Sent: ${when(t.sentAt)}  ·  Status: ${status}  ·  Printed: ${when(new Date().toISOString())}`, W / 2, 30, { align: "center" });
  const side = (label: string, b: Branch | undefined, x: number) => {
    doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.text(label, x, 40);
    doc.setFont("helvetica", "normal"); doc.setFontSize(8.5);
    const lines = [b?.name ?? "—", b?.address || "", b?.phone ? `Tel: ${b.phone}` : "", `PCN premises licence: ${b?.premiseLicense || "—"}`].filter(Boolean);
    let y = 45;
    for (const l of lines) { for (const part of doc.splitTextToSize(l, W / 2 - 22) as string[]) { doc.text(part, x, y); y += 4.2; } }
    return y;
  };
  const yEnd = Math.max(side("FROM", from, 14), side("TO", to, W / 2 + 4));
  autoTable(doc, {
    startY: yEnd + 3,
    head: [["#", "Product", "Batch", "Expiry", "Controlled", "Qty sent", "Qty received"]],
    body: t.items.map((i, n) => [String(n + 1), i.productName, i.batch || "—", i.expiry || "—", i.controlled ? "Yes" : "—",
      num(i.qtySent), t.status === "received" ? num(i.qtyReceived ?? 0) : t.status === "cancelled" ? "—" : ""]),
    foot: [["", `${t.items.length} product${t.items.length === 1 ? "" : "s"}`, "", "", "", num(sentUnits(t)), t.status === "received" ? num(receivedUnits(t)) : ""]],
    styles: { fontSize: 8, cellPadding: 1.5 },
    headStyles: { fillColor: [22, 101, 52] },
    footStyles: { fillColor: [240, 240, 240], textColor: 20, fontStyle: "bold" },
    columnStyles: { 0: { cellWidth: 8 }, 5: { halign: "right" }, 6: { halign: "right", cellWidth: 24 } },
  });
  let y = ((doc as any).lastAutoTable?.finalY ?? yEnd + 30) + 6;
  doc.setFontSize(8.5);
  const para = (text: string) => { for (const part of doc.splitTextToSize(text, W - 28) as string[]) { doc.text(part, 14, y); y += 4.2; } y += 1; };
  if (t.hasControlled) para("Includes controlled drugs (see the Controlled column).");
  if (t.note) para(`Note: ${t.note}`);
  if (t.receiveNote) para(`Note on receipt: ${t.receiveNote}`);
  if (t.cancelReason) para(`Cancelled ${when(t.cancelledAt)} by ${t.cancelledByName ?? "—"}. Reason: ${t.cancelReason}`);
  y += 6;
  const sign = (label: string, name: string | undefined, x: number) => {
    doc.setFont("helvetica", "bold"); doc.text(label, x, y);
    doc.setFont("helvetica", "normal");
    doc.text(`Name: ${name ?? "______________________________"}`, x, y + 7);
    doc.text("Signature: ________________________", x, y + 14);
    doc.text("Date: ____________________________", x, y + 21);
  };
  sign("Sent by", t.sentByName, 14);
  sign("Received by", t.receivedByName, W / 2 + 4);
  doc.setFontSize(7); doc.setTextColor(120);
  doc.text("Generated by PharmaGuard NG", W / 2, doc.internal.pageSize.getHeight() - 8, { align: "center" });
  doc.save(`Transfer-${transferLabel(t.number)}.pdf`);
}

export default function Transfers() {
  const b = useBranch();
  const tr = useTransfers();
  const settings = useStore((s) => s.settings);
  const products = useStore((s) => s.products);
  const stock = useStore((s) => s.branchStock);
  const role = useStore((s) => s.user?.memberRole);
  const [filter, setFilter] = useState<Filter>("in_transit");
  const [q, setQ] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [viewId, setViewId] = useState<string | null>(null);
  const [receiveId, setReceiveId] = useState<string | null>(null);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [newOpen, setNewOpen] = useState(false);

  const branchOf = (id: string) => b.branches.find((x) => x.id === id);
  const openBranches = b.branches.filter((x) => x.status === "open");
  const sendable = openBranches.filter((x) => tr.canSendFrom(x.id));
  const canStart = openBranches.length > 1 && sendable.length > 0;

  // read again when the page opens (sent from another branch or device meanwhile)
  useEffect(() => { void store.reloadTransfers(); }, []);
  const refresh = async () => {
    setRefreshing(true);
    const ok = await store.reloadTransfers();
    setRefreshing(false);
    if (!ok) toast.error("Transfers could not be loaded. Check the connection and try again.");
  };

  const counts = useMemo(() => {
    const c = { in_transit: 0, received: 0, cancelled: 0, all: tr.list.length } as Record<Filter, number>;
    for (const t of tr.list) c[t.status] += 1;
    return c;
  }, [tr.list]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase().replace(/^tr-?0*/, "");
    return tr.list.filter((t) => (filter === "all" || t.status === filter)
      && (!s || String(t.number) === s || transferLabel(t.number).toLowerCase().includes(q.trim().toLowerCase())
          || t.items.some((i) => i.productName.toLowerCase().includes(q.trim().toLowerCase()))));
  }, [tr.list, filter, q]);

  const view = tr.list.find((t) => t.id === viewId) ?? null;
  const receiving = tr.list.find((t) => t.id === receiveId) ?? null;
  const cancelling = tr.list.find((t) => t.id === cancelId) ?? null;
  const scopeName = b.isAll || !b.current ? "all branches" : b.current.name;

  if (b.loaded && b.branches.length < 2) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Stock Transfers</h1>
        <Card className="shadow-card"><CardContent className="p-6 text-sm text-muted-foreground">
          Transfers move stock between branches, so they need at least two branches.{" "}
          {role === "Owner" ? <>Add a branch in <Link to="/settings?tab=branches" className="font-medium text-primary hover:underline">Settings → Branches</Link>.</> : "The Owner adds branches in Settings → Branches."}
        </CardContent></Card>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Stock Transfers</h1>
          <p className="text-sm text-muted-foreground">
            Move stock between branches. It leaves the sending branch when sent, and goes into the receiving branch when received.
            {" "}Showing <span className="font-medium text-foreground">{scopeName}</span>.
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" size="icon" title="Read the transfers again" onClick={() => { void refresh(); }} disabled={refreshing}>
            {refreshing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          </Button>
          {canStart && (
            <Button onClick={() => setNewOpen(true)}><Plus className="mr-1.5 h-4 w-4" />New transfer</Button>
          )}
        </div>
      </div>

      {tr.waiting.length > 0 && (
        <div role="status" className="flex items-start gap-2 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2.5 text-sm text-amber-800 dark:text-amber-200">
          <Truck className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            <strong>{tr.waiting.length} transfer{tr.waiting.length === 1 ? " is" : "s are"} on the way</strong> to {b.isAll || !b.current ? "your branches" : b.current.name}.
            {" "}When the goods arrive, count them and press <strong>Receive</strong>: what arrived goes into the branch's stock.
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1 rounded-lg bg-muted p-1">
          {FILTERS.map((f) => (
            <button key={f.key} type="button" onClick={() => setFilter(f.key)}
              className={cn("rounded-md px-3 py-1.5 text-sm transition-colors", filter === f.key ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground")}>
              {f.label} <span className="tabular-nums text-xs text-muted-foreground">({counts[f.key]})</span>
            </button>
          ))}
        </div>
        <div className="relative min-w-[180px] flex-1 sm:max-w-xs">
          <Search className="absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-8" placeholder="Search TR number or product" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>

      {/* the list: cards on phones, tablets and small laptops; a table on wide screens */}
      {(!tr.loaded || shown.length === 0) ? (
        <Card className="shadow-card"><CardContent className="py-8 text-center text-sm text-muted-foreground">
          {!tr.loaded ? <><Loader2 className="mr-2 inline h-4 w-4 animate-spin" />Loading transfers…</>
            : q ? "No transfer matches the search." : filter === "in_transit" ? "Nothing is on the way." : "No transfers here yet."}
        </CardContent></Card>
      ) : (
        <>
          <div className="grid gap-2 md:grid-cols-2 xl:hidden">
            {shown.map((t) => (
              <Card key={t.id} className="shadow-card">
                <CardContent className="space-y-1.5 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <button type="button" className="font-mono font-medium text-primary hover:underline" onClick={() => setViewId(t.id)}>{transferLabel(t.number)}</button>
                    <StatusBadge t={t} />
                  </div>
                  <div className="flex flex-wrap items-center gap-1 text-sm font-medium">
                    {tr.name(t.fromBranchId)}<ArrowRight className="h-3.5 w-3.5 text-muted-foreground" />{tr.name(t.toBranchId)}
                  </div>
                  <div className="text-sm">{t.items.length} product{t.items.length === 1 ? "" : "s"} · {units(sentUnits(t))}
                    {t.hasControlled && <span className="ml-1.5 inline-flex items-center gap-0.5 text-[11px] font-medium text-destructive"><ShieldAlert className="h-3 w-3" />Controlled</span>}
                  </div>
                  <div className="text-[11px] text-muted-foreground">Sent {when(t.sentAt)} by {t.sentByName ?? "—"}</div>
                  <RowActions t={t} canReceive={tr.canReceive(t)} onReceive={() => setReceiveId(t.id)} onView={() => setViewId(t.id)}
                    onPdf={() => transferNotePdf(t, branchOf(t.fromBranchId), branchOf(t.toBranchId), settings.name)} className="flex-wrap justify-start pt-1" />
                </CardContent>
              </Card>
            ))}
          </div>
          <Card className="hidden shadow-card xl:block">
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <Table className="min-w-[880px] table-fixed">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[130px]">Transfer</TableHead>
                      <TableHead className="w-[230px]">From → To</TableHead>
                      <TableHead>Products</TableHead>
                      <TableHead className="w-[170px]">Status</TableHead>
                      <TableHead className="w-[250px] text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {shown.map((t) => (
                      <TableRow key={t.id}>
                        <TableCell className="align-top">
                          <button type="button" className="whitespace-nowrap font-mono font-medium text-primary hover:underline" onClick={() => setViewId(t.id)}>{transferLabel(t.number)}</button>
                          <div className="whitespace-nowrap text-[11px] text-muted-foreground">{when(t.sentAt)}</div>
                        </TableCell>
                        <TableCell className="align-top">
                          <div className="flex flex-wrap items-center gap-1 text-sm">
                            <span className="font-medium">{tr.name(t.fromBranchId)}</span>
                            <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" />
                            <span className="font-medium">{tr.name(t.toBranchId)}</span>
                          </div>
                          <div className="truncate text-[11px] text-muted-foreground" title={t.sentByName}>Sent by {t.sentByName ?? "—"}</div>
                        </TableCell>
                        <TableCell className="align-top text-sm">
                          <div>{t.items.length} product{t.items.length === 1 ? "" : "s"} · {units(sentUnits(t))}</div>
                          <div className="truncate text-[11px] text-muted-foreground" title={t.items.map((i) => i.productName).join(", ")}>
                            {t.items.slice(0, 2).map((i) => i.productName).join(", ")}{t.items.length > 2 ? ` +${t.items.length - 2} more` : ""}
                          </div>
                          {t.hasControlled && (
                            <span className="mt-0.5 inline-flex items-center gap-0.5 text-[10px] font-medium text-destructive"><ShieldAlert className="h-3 w-3" />Controlled drugs</span>
                          )}
                        </TableCell>
                        <TableCell className="align-top"><StatusBadge t={t} /></TableCell>
                        <TableCell className="align-top text-right">
                          <RowActions t={t} canReceive={tr.canReceive(t)} onReceive={() => setReceiveId(t.id)} onView={() => setViewId(t.id)}
                            onPdf={() => transferNotePdf(t, branchOf(t.fromBranchId), branchOf(t.toBranchId), settings.name)} className="flex-nowrap justify-end" />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </>
      )}

      {view && (
        <DetailsDialog t={view} onClose={() => setViewId(null)} name={tr.name}
          canReceive={tr.canReceive(view)} canCancel={tr.canCancel(view)}
          onReceive={() => { setViewId(null); setReceiveId(view.id); }}
          onCancel={() => { setViewId(null); setCancelId(view.id); }}
          onPdf={() => transferNotePdf(view, branchOf(view.fromBranchId), branchOf(view.toBranchId), settings.name)} />
      )}
      {receiving && <ReceiveDialog t={receiving} name={tr.name} onClose={() => setReceiveId(null)} />}
      {cancelling && <CancelDialog t={cancelling} name={tr.name} onClose={() => setCancelId(null)} />}
      {newOpen && (
        <NewTransferDialog
          sendable={sendable} open={openBranches} products={products} stock={stock}
          defaultFrom={b.current && tr.canSendFrom(b.current.id) ? b.current.id : sendable[0]?.id ?? ""}
          onClose={() => setNewOpen(false)}
          onSent={(id) => { setNewOpen(false); setFilter("in_transit"); setViewId(id); }} />
      )}
    </div>
  );
}

function RowActions({ t, canReceive, onReceive, onView, onPdf, className }: {
  t: StockTransfer; canReceive: boolean; onReceive: () => void; onView: () => void; onPdf: () => void; className?: string;
}) {
  return (
    <div className={cn("flex gap-1", className)}>
      {canReceive && <Button size="sm" onClick={onReceive}><PackageCheck className="mr-1 h-3.5 w-3.5" />Receive</Button>}
      <Button size="sm" variant="outline" onClick={onView}>View</Button>
      <Button size="icon" variant="ghost" className="h-8 w-8" title={`Transfer note (PDF) ${transferLabel(t.number)}`} onClick={onPdf}>
        <FileText className="h-4 w-4" />
      </Button>
    </div>
  );
}

function DetailsDialog({ t, name, canReceive, canCancel, onClose, onReceive, onCancel, onPdf }: {
  t: StockTransfer; name: (id: string) => string; canReceive: boolean; canCancel: boolean;
  onClose: () => void; onReceive: () => void; onCancel: () => void; onPdf: () => void;
}) {
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="grid-cols-[minmax(0,1fr)] max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <ArrowLeftRight className="h-5 w-5 text-primary" />{transferLabel(t.number)} <StatusBadge t={t} />
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <div className="flex flex-wrap items-center gap-1.5 font-medium">
            <Building2 className="h-4 w-4 text-muted-foreground" />{name(t.fromBranchId)}<ArrowRight className="h-4 w-4 text-muted-foreground" />{name(t.toBranchId)}
          </div>
          <div className="grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
            <div>Sent {when(t.sentAt)} by <span className="text-foreground">{t.sentByName ?? "—"}</span></div>
            {t.status === "received" && <div>Received {when(t.receivedAt)} by <span className="text-foreground">{t.receivedByName ?? "—"}</span></div>}
            {t.status === "cancelled" && <div>Cancelled {when(t.cancelledAt)} by <span className="text-foreground">{t.cancelledByName ?? "—"}</span></div>}
          </div>
          {t.note && <p className="rounded-md border bg-muted/30 px-2 py-1.5 text-xs"><span className="font-medium">Note:</span> {t.note}</p>}
          {t.receiveNote && <p className="rounded-md border bg-muted/30 px-2 py-1.5 text-xs"><span className="font-medium">Note on receipt:</span> {t.receiveNote}</p>}
          {t.cancelReason && <p className="rounded-md border bg-muted/30 px-2 py-1.5 text-xs"><span className="font-medium">Why cancelled:</span> {t.cancelReason}</p>}
          {t.hasControlled && (
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground"><ShieldAlert className="mt-px h-3.5 w-3.5 shrink-0 text-destructive" />
              Includes controlled drugs (marked with the red shield).</p>
          )}
          <div className="overflow-x-auto rounded-md border">
            <Table className="min-w-[520px]">
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead>Batch</TableHead>
                  <TableHead>Expiry</TableHead>
                  <TableHead className="text-right">Sent</TableHead>
                  <TableHead className="text-right">Received</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {t.items.map((i) => {
                  const short = t.status === "received" && (i.qtyReceived ?? 0) < i.qtySent;
                  return (
                    <TableRow key={i.productId}>
                      <TableCell>
                        <span className="font-medium">{i.productName}</span>
                        {i.controlled && <ShieldAlert className="ml-1 inline h-3.5 w-3.5 text-destructive" aria-label="Controlled drug" />}
                      </TableCell>
                      <TableCell className="font-mono text-xs">{i.batch || "—"}</TableCell>
                      <TableCell className="whitespace-nowrap text-xs">{i.expiry || "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">{num(i.qtySent)}</TableCell>
                      <TableCell className={cn("text-right tabular-nums", short && "font-medium text-destructive")}>
                        {t.status === "received" ? num(i.qtyReceived ?? 0) : "—"}{short ? ` (${num(i.qtySent - (i.qtyReceived ?? 0))} short)` : ""}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </div>
        <DialogFooter className="flex-col-reverse gap-2 sm:flex-row sm:justify-between">
          <Button variant="outline" onClick={onPdf}><FileText className="mr-1.5 h-4 w-4" />Transfer note (PDF)</Button>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            {canCancel && <Button variant="outline" className="text-destructive" onClick={onCancel}><Ban className="mr-1.5 h-4 w-4" />Cancel transfer</Button>}
            {canReceive && <Button onClick={onReceive}><PackageCheck className="mr-1.5 h-4 w-4" />Receive</Button>}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReceiveDialog({ t, name, onClose }: { t: StockTransfer; name: (id: string) => string; onClose: () => void }) {
  const [got, setGot] = useState<Record<string, string>>(() => Object.fromEntries(t.items.map((i) => [i.productId, String(i.qtySent)])));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const parsed = t.items.map((i) => {
    const raw = (got[i.productId] ?? "").trim();
    const v = /^\d+$/.test(raw) ? Number(raw) : NaN;
    return { i, v, bad: !Number.isFinite(v) || v < 0 || v > i.qtySent };
  });
  const anyBad = parsed.some((p) => p.bad);
  const short = parsed.filter((p) => !p.bad && p.v < p.i.qtySent);
  const needNote = short.length > 0;
  const noteOk = !needNote || note.trim().length >= 3;
  const submit = async () => {
    if (anyBad || !noteOk || busy) return;
    setBusy(true);
    const all = short.length === 0;
    const r = await store.receiveTransfer(t.id, all ? null : parsed.map((p) => ({ productId: p.i.productId, quantityReceived: p.v })), note);
    setBusy(false);
    if (r.ok === false) { toast.error(`${transferLabel(t.number)} was not received: ${r.error}`, { duration: 10000 }); return; }
    toast.success(all ? `${transferLabel(t.number)} received: everything is in ${name(t.toBranchId)}'s stock`
      : `${transferLabel(t.number)} received with a shortage of ${num(short.reduce((a, p) => a + p.i.qtySent - p.v, 0))}: recorded for the Owner`);
    onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="grid-cols-[minmax(0,1fr)] max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader><DialogTitle>Receive {transferLabel(t.number)} into {name(t.toBranchId)}</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">
          Count what arrived from <span className="font-medium text-foreground">{name(t.fromBranchId)}</span>. Each figure starts at what was sent; change it if less arrived.
          What arrived goes into {name(t.toBranchId)}'s stock.
        </p>
        {/* one row per product; on a phone the figures sit under the name, so nothing needs sideways scrolling */}
        <div className="divide-y rounded-md border">
          {parsed.map(({ i, v, bad }) => (
            <div key={i.productId} className="flex flex-wrap items-start gap-x-4 gap-y-2 p-3 sm:flex-nowrap">
              <div className="min-w-0 basis-full sm:flex-1 sm:basis-auto">
                <span className="font-medium">{i.productName}</span>
                {i.controlled && <ShieldAlert className="ml-1 inline h-3.5 w-3.5 text-destructive" aria-label="Controlled drug" />}
                <div className="text-[11px] text-muted-foreground">Batch {i.batch || "—"} · Exp {i.expiry || "—"}</div>
              </div>
              <div className="ml-auto flex shrink-0 items-start gap-4">
                <div className="text-right">
                  <div className="text-[11px] text-muted-foreground">Sent</div>
                  <div className="pt-1.5 tabular-nums">{num(i.qtySent)}</div>
                </div>
                <div className="w-24 text-right">
                  <div className="text-[11px] text-muted-foreground">Arrived</div>
                  <Input type="number" inputMode="numeric" min={0} max={i.qtySent} aria-label={`Arrived: ${i.productName}`}
                    className={cn("h-9 w-24 text-right", bad && "border-destructive")}
                    value={got[i.productId] ?? ""} onChange={(e) => setGot({ ...got, [i.productId]: e.target.value })} />
                  {!bad && v < i.qtySent && <div className="mt-0.5 text-[11px] text-destructive">{num(i.qtySent - v)} short</div>}
                  {bad && <div className="mt-0.5 text-[11px] text-destructive">0 to {num(i.qtySent)}</div>}
                </div>
              </div>
            </div>
          ))}
        </div>
        <div>
          <Label>{needNote ? "Why is it short? (needed)" : "Note (optional)"}</Label>
          <Textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)}
            placeholder={needNote ? "e.g. one carton damaged on the way" : "Anything to record about this delivery"} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Close</Button>
          <Button onClick={() => { void submit(); }} disabled={anyBad || !noteOk || busy}>
            {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <PackageCheck className="mr-1.5 h-4 w-4" />}Receive into {name(t.toBranchId)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CancelDialog({ t, name, onClose }: { t: StockTransfer; name: (id: string) => string; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (reason.trim().length < 3 || busy) return;
    setBusy(true);
    const r = await store.cancelTransfer(t.id, reason);
    setBusy(false);
    if (r.ok === false) { toast.error(`${transferLabel(t.number)} was not cancelled: ${r.error}`, { duration: 10000 }); return; }
    toast.success(`${transferLabel(t.number)} cancelled: the stock is back in ${name(t.fromBranchId)}`);
    onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="grid-cols-[minmax(0,1fr)] sm:max-w-md">
        <DialogHeader><DialogTitle>Cancel {transferLabel(t.number)}?</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">
          All {units(sentUnits(t))} go back into <span className="font-medium text-foreground">{name(t.fromBranchId)}</span>'s stock.
          Only cancel if the goods did not leave, or came back. If they left but some never arrived, {name(t.toBranchId)} should receive what arrived (with a note) instead, so the loss is recorded.
        </p>
        <div>
          <Label>Reason (needed)</Label>
          <Textarea rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. sent by mistake; driver did not leave" />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Keep it</Button>
          <Button variant="destructive" onClick={() => { void submit(); }} disabled={reason.trim().length < 3 || busy}>
            {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Ban className="mr-1.5 h-4 w-4" />}Cancel transfer
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type Line = { productId: string; qty: string };
function NewTransferDialog({ sendable, open, products, stock, defaultFrom, onClose, onSent }: {
  sendable: Branch[]; open: Branch[]; products: Product[]; stock: Record<string, Record<string, BranchStock>>;
  defaultFrom: string; onClose: () => void; onSent: (id: string) => void;
}) {
  const [from, setFrom] = useState(defaultFrom);
  const [to, setTo] = useState(() => open.find((x) => x.id !== defaultFrom)?.id ?? "");
  const [lines, setLines] = useState<Line[]>([]);
  const [find, setFind] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  // what the sending branch has (its own list, with stock)
  const available = useMemo(
    () => branchView(products, stock, from, { listOnly: true }).filter((p) => p.active !== false && p.quantity > 0),
    [products, stock, from]);
  const byId = useMemo(() => new Map(available.map((p) => [p.id, p])), [available]);
  // Search the way people expect: every typed word must be the START of a
  // word in the name or generic name, so "a" finds "Amoxicillin" and
  // "Vitamin A" but not "Paracetamol", and "para 500" finds "Paracetamol
  // 500mg". From 3 letters a word may also be inside a word ("cillin" finds
  // "Amoxicillin"). A full barcode or batch, or the start of a batch, also
  // works. Best first: name starts with what was typed, then a word of the
  // name, then the generic name, then the batch, then inside a word; A to Z
  // (numbers in order: 500mg before 1000mg), and for one drug the batch that
  // expires first.
  const MAX_SHOWN = 20;
  const { matches, matchCount } = useMemo(() => {
    const raw = find.trim(), term = raw.toLowerCase();
    if (!term) return { matches: [] as Product[], matchCount: 0 };
    const wordsOf = (x: string) => x.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    const words = wordsOf(term);
    const inList = new Set(lines.map((l) => l.productId));
    const rank = (p: Product) => {
      const name = p.name.toLowerCase(), batch = (p.batch || "").toLowerCase();
      if ((p.barcode && p.barcode === raw) || (batch && batch === term)) return 0;
      if (name.startsWith(term)) return 1;
      const nameWords = wordsOf(p.name), allWords = [...nameWords, ...wordsOf(p.generic || "")];
      const startsAWord = (ws: string[]) => words.length > 0 && words.every((w) => ws.some((x) => x.startsWith(w)));
      if (startsAWord(nameWords)) return 2;
      if (startsAWord(allWords)) return 3;
      if (batch && batch.startsWith(term)) return 4;
      const hay = `${name} ${(p.generic || "").toLowerCase()} ${batch}`;
      if (words.length > 0 && words.every((w) => w.length >= 3 && hay.includes(w))) return 5;
      return -1;
    };
    const found = available
      .filter((p) => !inList.has(p.id))
      .map((p) => ({ p, r: rank(p) }))
      .filter((x) => x.r >= 0)
      .sort((a, b) => a.r - b.r || a.p.name.localeCompare(b.p.name, undefined, { numeric: true, sensitivity: "base" }) || (a.p.expiry || "9999").localeCompare(b.p.expiry || "9999"))
      .map((x) => x.p);
    return { matches: found.slice(0, MAX_SHOWN), matchCount: found.length };
  }, [find, available, lines]);
  const fromName = open.find((x) => x.id === from)?.name ?? "";
  const toName = open.find((x) => x.id === to)?.name ?? "";
  const changeFrom = (id: string) => {
    setFrom(id); setLines([]);
    if (to === id) setTo(open.find((x) => x.id !== id)?.id ?? "");
  };
  const rows = lines.map((l) => {
    const p = byId.get(l.productId);
    const have = p?.quantity ?? 0;
    const v = /^\d+$/.test(l.qty.trim()) ? Number(l.qty.trim()) : NaN;
    return { l, p, have, v, bad: !p || !Number.isFinite(v) || v < 1 || v > have };
  });
  const total = rows.reduce((a, r) => a + (r.bad ? 0 : r.v), 0);
  const ready = !!from && !!to && from !== to && rows.length > 0 && !rows.some((r) => r.bad) && !busy;
  const add = (id: string) => {
    if (lines.length >= MAX_LINES) { toast.error(`At most ${MAX_LINES} products per transfer`); return; }
    setLines([...lines, { productId: id, qty: "1" }]); setFind("");
  };
  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    const r = await store.sendTransfer(from, to, rows.map((x) => ({ productId: x.l.productId, quantity: x.v })), note);
    setBusy(false);
    if (r.ok === false) { toast.error(`The transfer was not sent: ${r.error}`, { duration: 10000 }); return; }
    toast.success(`${transferLabel(r.number)} sent: ${units(total)} on the way from ${fromName} to ${toName}. Print the transfer note to send with the goods.`, { duration: 8000 });
    onSent(r.id);
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="grid-cols-[minmax(0,1fr)] max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader><DialogTitle>New stock transfer</DialogTitle></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-[1fr_auto_1fr] sm:items-end">
          <div>
            <Label>From</Label>
            <Select value={from} onValueChange={changeFrom}>
              <SelectTrigger><SelectValue placeholder="Sending branch" /></SelectTrigger>
              <SelectContent>{sendable.map((x) => <SelectItem key={x.id} value={x.id}>{x.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <ArrowRight className="mx-auto hidden h-5 w-5 text-muted-foreground sm:mb-2.5 sm:block" />
          <div>
            <Label>To</Label>
            <Select value={to} onValueChange={setTo}>
              <SelectTrigger><SelectValue placeholder="Receiving branch" /></SelectTrigger>
              <SelectContent>{open.filter((x) => x.id !== from).map((x) => <SelectItem key={x.id} value={x.id}>{x.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        </div>

        <div className="relative">
          <Label>Add products from {fromName || "the sending branch"}</Label>
          <div className="relative">
            <Search className="absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-8" placeholder="Type a product name, batch or barcode" value={find} onChange={(e) => setFind(e.target.value)} />
          </div>
          {find.trim() && (
            <div className="mt-1 max-h-56 overflow-y-auto rounded-md border bg-popover shadow-sm">
              {matches.length === 0 && <div className="px-3 py-2 text-sm text-muted-foreground">No product with stock in {fromName} matches.</div>}
              {matchCount > matches.length && (
                <div className="border-b px-3 py-1.5 text-[11px] text-muted-foreground">
                  Showing {matches.length} of {num(matchCount)}: type more of the name to narrow it down.
                </div>
              )}
              {matches.map((p) => (
                <button key={p.id} type="button" onClick={() => add(p.id)}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{p.name}{p.controlled && <ShieldAlert className="ml-1 inline h-3.5 w-3.5 text-destructive" />}</span>
                    <span className="block truncate text-[11px] text-muted-foreground">Batch {p.batch || "—"} · Exp {p.expiry || "—"}</span>
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{num(p.quantity)} in stock</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* one row per product; on a phone the figures sit under the name, so nothing needs sideways scrolling */}
        <div className="divide-y rounded-md border">
          {rows.length === 0 && (
            <div className="px-3 py-6 text-center text-sm text-muted-foreground">Search above and add the products to send.</div>
          )}
          {rows.map(({ l, p, have, v, bad }) => (
            <div key={l.productId} className="flex flex-wrap items-start gap-x-4 gap-y-2 p-3 sm:flex-nowrap">
              <div className="flex min-w-0 basis-full items-start gap-2 sm:flex-1 sm:basis-auto">
                <div className="min-w-0 flex-1">
                  <span className="font-medium">{p?.name ?? "No longer in stock here"}</span>
                  {p?.controlled && <ShieldAlert className="ml-1 inline h-3.5 w-3.5 text-destructive" aria-label="Controlled drug" />}
                  {p && <div className="text-[11px] text-muted-foreground">Batch {p.batch || "—"} · Exp {p.expiry || "—"}</div>}
                </div>
                <Button type="button" size="icon" variant="ghost" className="-mr-1 -mt-1 h-8 w-8 shrink-0 sm:hidden" title="Remove"
                  onClick={() => setLines(lines.filter((x) => x.productId !== l.productId))}><X className="h-4 w-4" /></Button>
              </div>
              <div className="ml-auto flex shrink-0 items-start gap-4">
                <div className="text-right">
                  <div className="text-[11px] text-muted-foreground">In stock</div>
                  <div className="pt-1.5 tabular-nums">{num(have)}</div>
                </div>
                <div className="text-right">
                  <div className="text-[11px] text-muted-foreground">Send</div>
                  <div className="flex items-center justify-end gap-1">
                    <Input type="number" inputMode="numeric" min={1} max={have} aria-label={`Send: ${p?.name ?? ""}`}
                      className={cn("h-9 w-24 text-right", bad && "border-destructive")} value={l.qty}
                      onChange={(e) => setLines(lines.map((x) => (x.productId === l.productId ? { ...x, qty: e.target.value } : x)))} />
                    <Button type="button" size="sm" variant="outline" className="h-9 px-2" disabled={!p} title={`Send all ${num(have)}`}
                      onClick={() => setLines(lines.map((x) => (x.productId === l.productId ? { ...x, qty: String(have) } : x)))}>All</Button>
                  </div>
                  {bad && p && <div className="mt-0.5 text-[11px] text-destructive">1 to {num(have)}</div>}
                  {!bad && v === have && <div className="mt-0.5 text-[11px] text-muted-foreground">all of it</div>}
                </div>
                <Button type="button" size="icon" variant="ghost" className="mt-4 hidden h-8 w-8 sm:inline-flex" title="Remove"
                  onClick={() => setLines(lines.filter((x) => x.productId !== l.productId))}><X className="h-4 w-4" /></Button>
              </div>
            </div>
          ))}
        </div>

        <div>
          <Label>Note (optional)</Label>
          <Textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. driver's name, vehicle, why it is needed" />
        </div>
        <p className="text-xs text-muted-foreground">
          {rows.length > 0 ? <>{rows.length} product{rows.length === 1 ? "" : "s"}, {units(total)}. </> : null}
          The stock leaves {fromName || "the sending branch"} as soon as you send, and goes into {toName || "the receiving branch"} when it is received there.
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Close</Button>
          <Button onClick={() => { void submit(); }} disabled={!ready}>
            {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Truck className="mr-1.5 h-4 w-4" />}Send transfer
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
