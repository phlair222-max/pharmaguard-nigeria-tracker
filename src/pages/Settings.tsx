import { useCallback, useEffect, useMemo, useRef, useState } from "react"; // STEP 36j: + useCallback
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { store, useStore, usePlan, GRACE_PERIOD_DAYS, explainLoadError, useBranch, type Branch, type BranchDetails, type ExtraBranchQuote, type BillingSummary } from "@/lib/store"; // STEP 35c: one grace-period length; STEP 36j: explainLoadError; STEP 37d-4: + branches; STEP 37f-3d: + extra branches, bill
import { toast } from "sonner";
import { Building2, Upload, ImageIcon, User, Shield, FileCheck2, KeyRound, LogOut, CheckCircle2, XCircle, Eye, EyeOff, Users, Mail, Trash2, ToggleLeft, ToggleRight, CreditCard, AlertTriangle, Zap, Check, Store, Plus, Pencil, MapPin, Phone, RotateCcw, Ban } from "lucide-react"; // STEP 37d-4: + Store, Plus, Pencil, MapPin, Phone, RotateCcw, Ban
import { supabase } from "@/integrations/supabase/client";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"; // STEP 37d-4
import { format } from "date-fns";
import { useSearchParams } from "react-router-dom";
import { ApiKeysTab } from "@/components/ApiKeysTab"; // STEP 36k

async function fileToDataUrl(file: File, max = 400): Promise<string> {
  const dataUrl = await new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = rej;
    r.readAsDataURL(file);
  });
  return await new Promise<string>((res) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      c.getContext("2d")!.drawImage(img, 0, 0, w, h);
      res(c.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => res(dataUrl);
    img.src = dataUrl;
  });
}

type CompliancePrefs = {
  expiryAlertDays: number;
  lowStockAlerts: boolean;
  controlledRequirePrescriber: boolean;
  receiptFooter: string;
};
const PREF_KEY = "pharmaguard_prefs";
const loadPrefs = (): CompliancePrefs => {
  try {
    return {
      expiryAlertDays: 30,
      lowStockAlerts: true,
      controlledRequirePrescriber: true,
      receiptFooter: "Thank you for your patronage. Goods sold are not returnable except defective.",
      ...(JSON.parse(localStorage.getItem(PREF_KEY) || "{}")),
    };
  } catch {
    return {
      expiryAlertDays: 30,
      lowStockAlerts: true,
      controlledRequirePrescriber: true,
      receiptFooter: "Thank you for your patronage.",
    };
  }
};

export default function Settings() {
  const settings = useStore((s) => s.settings);
  const user = useStore((s) => s.user);
  const loginActivity = useStore((s) => s.loginActivity);
  const [searchParams] = useSearchParams();
  const pagePlan = usePlan(); // STEP 36k

  const normalize = (s: typeof settings) => ({
    ...s,
    logo: s.logo ?? "",
    ownerPhoto: s.ownerPhoto ?? "",
    ownerName: s.ownerName ?? "",
    email: s.email ?? "",
    premiseLicense: s.premiseLicense ?? "",
    vatEnabled: s.vatEnabled ?? false,
    vatRate: s.vatRate ?? 7.5,
  });

  const [draft, setDraft] = useState(() => normalize(settings));
  const [prefs, setPrefs] = useState<CompliancePrefs>(loadPrefs());
  const logoRef = useRef<HTMLInputElement>(null);
  const ownerRef = useRef<HTMLInputElement>(null);

  const isOwnerOrLegacyAdmin =
    user?.memberRole === "Owner" || (user?.role === "Admin" && !user?.memberRole);
  // STEP 36k: the Owner manages the pharmacy's API keys when its plan includes
  // the API, or when it is an API client (also when its plan has lapsed, so a
  // key can still be revoked). The database checks all of this again.
  const showApiKeys = user?.memberRole === "Owner" && (pagePlan.canApiAccess || user?.isApiClient === true);
  // STEP 37d-4: only the Owner adds, changes, closes and reopens branches (the database checks it too)
  const showBranches = user?.memberRole === "Owner";
  const branchInfo = useBranch();
  const severalBranches = branchInfo.loaded && branchInfo.branches.length > 1; // the pharmacy has (or had) more than one
  // FIX: supports deep-linking from the sidebar's "Upgrade" link
  // (?tab=billing) straight into this tab, instead of landing on Details
  // and making the Owner hunt for it.
  const requestedTab = searchParams.get("tab");
  const initialTab =
    requestedTab === "billing" && isOwnerOrLegacyAdmin
      ? "billing"
      : requestedTab === "team" && isOwnerOrLegacyAdmin
      ? "team"
      : requestedTab === "api" && showApiKeys // STEP 36k
      ? "api"
      : requestedTab === "branches" && showBranches // STEP 37d-4
      ? "branches"
      : "details";
  // STEP 37d-4: the open tab is kept here, so a button on one tab can open another
  const [tab, setTab] = useState(initialTab);

  useEffect(() => {
    setDraft(normalize(settings));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // STEP 37d-4: the address, phone and licence are also the Main branch's: when
  // they are changed in Settings → Branches, this tab shows the new ones (so
  // saving this tab later does not put the old ones back)
  // STEP 37e-4b: the same for the Pharmacist-in-Charge (the Main branch's Superintendent Pharmacist)
  useEffect(() => {
    setDraft((d) => ({ ...d, address: settings.address, phone: settings.phone, premiseLicense: settings.premiseLicense ?? "" }));
  }, [settings.address, settings.phone, settings.premiseLicense]);
  useEffect(() => {
    setDraft((d) => ({ ...d, ownerName: settings.ownerName ?? "" }));
  }, [settings.ownerName]);

  const uploadLogo = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { toast.error("Image must be under 5MB"); return; }
    const url = await fileToDataUrl(file, 400);
    setDraft((d) => ({ ...d, logo: url }));
  };

  const uploadOwnerPhoto = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { toast.error("Image must be under 5MB"); return; }
    const url = await fileToDataUrl(file, 400);
    setDraft((d) => ({ ...d, ownerPhoto: url }));
  };

  // STEP 37d-5c: the details, the logo and the pharmacist-in-charge are on one
  // tab and saved together (an emptied logo or photo is saved as removed)
  const saveDetails = () => {
    store.updateSettings({ ...draft, logo: draft.logo ?? "", ownerPhoto: draft.ownerPhoto ?? "" });
    toast.success("Pharmacy details saved");
  };

  const savePrefs = () => {
    localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
    store.updateSettings({
      vatEnabled: draft.vatEnabled,
      vatRate: draft.vatRate,
    });
    toast.success("Preferences saved");
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Pharmacy Settings</h1>
        <p className="text-sm text-muted-foreground">Manage pharmacy details and logo, security and compliance preferences</p>
      </div>

      <Tabs value={tab} onValueChange={setTab} /* STEP 37d-4: was defaultValue */>
        <TabsList className="flex flex-wrap h-auto">
          <TabsTrigger value="details"><Building2 className="mr-1.5 h-4 w-4" />Pharmacy Details</TabsTrigger>
          <TabsTrigger value="security"><Shield className="mr-1.5 h-4 w-4" />Security & Account</TabsTrigger>
          <TabsTrigger value="compliance"><FileCheck2 className="mr-1.5 h-4 w-4" />Reports & Compliance</TabsTrigger>
          {isOwnerOrLegacyAdmin && (
            <TabsTrigger value="billing"><CreditCard className="mr-1.5 h-4 w-4" />Plan & Billing</TabsTrigger>
          )}
          {isOwnerOrLegacyAdmin && (
            <TabsTrigger value="team"><Users className="mr-1.5 h-4 w-4" />Team</TabsTrigger>
          )}
          {showBranches && ( /* STEP 37d-4 */
            <TabsTrigger value="branches"><Store className="mr-1.5 h-4 w-4" />Branches</TabsTrigger>
          )}
          {showApiKeys && ( /* STEP 36k */
            <TabsTrigger value="api"><KeyRound className="mr-1.5 h-4 w-4" />API Keys</TabsTrigger>
          )}
        </TabsList>

        {/* STEP 37d-5c: "Branding & Logo" merged into Pharmacy Details: one tab, one Save */}
        <TabsContent value="details">
          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="shadow-card lg:col-span-2">
              <CardContent className="space-y-3 p-4">
                <div className="flex items-center gap-2 pb-2 text-sm font-medium"><Building2 className="h-4 w-4 text-primary" /> Pharmacy Details</div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="md:col-span-2"><Label>Pharmacy name</Label><Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></div>
                  <div className="md:col-span-2"><Label>Address</Label><Textarea rows={2} value={draft.address} onChange={(e) => setDraft({ ...draft, address: e.target.value })} /></div>
                  <div><Label>Phone</Label><Input value={draft.phone} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} /></div>
                  <div><Label>Email</Label><Input value={draft.email || ""} onChange={(e) => setDraft({ ...draft, email: e.target.value })} /></div>
                  <div className="md:col-span-2"><Label>Premise / PCN License</Label><Input value={draft.premiseLicense || ""} onChange={(e) => setDraft({ ...draft, premiseLicense: e.target.value })} /></div>
                </div>
                {/* STEP 37d-4: with several branches, say whose address, phone and licence these are */}
                {severalBranches && (
                  <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                    <Store className="mt-px h-3.5 w-3.5 shrink-0" />
                    <span>
                      The address, phone and PCN licence here are the <span className="font-medium text-foreground">Main branch's</span> (they print on its receipts and reports).
                      {" "}Each other branch has its own{showBranches ? <>, in <button type="button" className="font-medium text-primary underline-offset-2 hover:underline" onClick={() => setTab("branches")}>Settings → Branches</button></> : " (the Owner sets them in Settings → Branches)"}.
                    </span>
                  </p>
                )}
              </CardContent>
            </Card>

            <div className="space-y-4">
              <Card className="shadow-card">
                <CardContent className="space-y-3 p-4">
                  <div className="flex items-center gap-2 pb-1 text-sm font-medium">
                    <ImageIcon className="h-4 w-4 text-primary" /> Pharmacy Logo
                  </div>
                  <p className="text-xs text-muted-foreground">Square image. Shown in sidebar, dashboard header, and printed receipts.</p>
                  <div className="flex items-center gap-4">
                    {draft.logo
                      ? <img src={draft.logo} alt="logo" className="h-24 w-24 shrink-0 rounded-lg object-cover border bg-white" />
                      : <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-lg border bg-muted text-muted-foreground"><ImageIcon className="h-8 w-8" /></div>
                    }
                    <div className="space-y-2">
                      <input ref={logoRef} type="file" accept="image/*" className="hidden" onChange={(e) => uploadLogo(e.target.files?.[0])} />
                      <Button type="button" size="sm" variant="outline" onClick={() => logoRef.current?.click()}>
                        <Upload className="mr-1.5 h-3.5 w-3.5" />Upload logo
                      </Button>
                      {draft.logo && (
                        <Button type="button" size="sm" variant="ghost" onClick={() => setDraft({ ...draft, logo: "" })}>Remove</Button>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card className="shadow-card">
                <CardContent className="space-y-3 p-4">
                  <div className="flex items-center gap-2 pb-1 text-sm font-medium">
                    <User className="h-4 w-4 text-primary" /> Pharmacist-in-Charge
                  </div>
                  <p className="text-xs text-muted-foreground">Photo of the pharmacy owner / superintendent pharmacist. Appears top-right of the app header.</p>
                  {/* STEP 37e-4b */}
                  <p className="text-xs text-muted-foreground">The name is also the Main branch's Superintendent Pharmacist (Branches tab), printed on its Inspection PDF.</p>
                  <div className="flex items-center gap-4">
                    {draft.ownerPhoto
                      ? <img src={draft.ownerPhoto} alt="owner" className="h-24 w-24 shrink-0 rounded-full object-cover border" />
                      : <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-full border bg-muted text-muted-foreground"><User className="h-8 w-8" /></div>
                    }
                    <div className="min-w-0 flex-1 space-y-2">
                      <Input placeholder="Pharmacist name" maxLength={120} value={draft.ownerName || ""} onChange={(e) => setDraft({ ...draft, ownerName: e.target.value })} /> {/* STEP 37e-4b: at most 120, as in Branches */}
                      <input ref={ownerRef} type="file" accept="image/*" className="hidden" onChange={(e) => uploadOwnerPhoto(e.target.files?.[0])} />
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" size="sm" variant="outline" onClick={() => ownerRef.current?.click()}>
                          <Upload className="mr-1.5 h-3.5 w-3.5" />Upload photo
                        </Button>
                        {draft.ownerPhoto && (
                          <Button type="button" size="sm" variant="ghost" onClick={() => setDraft({ ...draft, ownerPhoto: "" })}>Remove</Button>
                        )}
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
          <div className="mt-3 flex justify-end">
            <Button onClick={saveDetails}>Save changes</Button>
          </div>
        </TabsContent>

        <TabsContent value="security">
          <SecurityTab username={user?.username ?? ""} loginActivity={loginActivity} />
        </TabsContent>

        <TabsContent value="compliance">
          <Card className="shadow-card">
            <CardContent className="space-y-4 p-4">
              <div className="flex items-center gap-2 text-sm font-medium"><FileCheck2 className="h-4 w-4 text-primary" /> Reports & Compliance Preferences</div>
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label>Expiry alert window (days)</Label>
                  <Input type="number" min={1} max={365} value={prefs.expiryAlertDays} onChange={(e) => setPrefs({ ...prefs, expiryAlertDays: parseInt(e.target.value) || 30 })} />
                  <p className="text-xs text-muted-foreground">Drugs expiring within this many days are flagged red.</p>
                </div>
                <div className="space-y-2">
                  <Label>Receipt footer message</Label>
                  <Textarea rows={3} value={prefs.receiptFooter} onChange={(e) => setPrefs({ ...prefs, receiptFooter: e.target.value })} />
                </div>
                <div className="flex items-center justify-between rounded-md border p-3">
                  <div>
                    <div className="text-sm font-medium">Low-stock alerts</div>
                    <div className="text-xs text-muted-foreground">Highlight items at or below reorder level</div>
                  </div>
                  <Switch checked={prefs.lowStockAlerts} onCheckedChange={(v) => setPrefs({ ...prefs, lowStockAlerts: v })} />
                </div>
                <div className="flex items-center justify-between rounded-md border p-3">
                  <div>
                    <div className="text-sm font-medium">Require prescriber for controlled drugs</div>
                    <div className="text-xs text-muted-foreground">Enforce doctor name + Rx ref at dispensing</div>
                  </div>
                  <Switch checked={prefs.controlledRequirePrescriber} onCheckedChange={(v) => setPrefs({ ...prefs, controlledRequirePrescriber: v })} />
                </div>
                <div className="flex items-center justify-between rounded-md border p-3">
                  <div>
                    <div className="text-sm font-medium">Charge VAT at checkout</div>
                    <div className="text-xs text-muted-foreground">FIRS requires VAT only if turnover ≥ ₦25M/year. Off by default.</div>
                  </div>
                  <Switch checked={draft.vatEnabled ?? false} onCheckedChange={(v) => setDraft({ ...draft, vatEnabled: v })} />
                </div>
                <div className="space-y-2">
                  <Label>VAT rate (%)</Label>
                  <Input type="number" min={0} max={100} step={0.5} disabled={!(draft.vatEnabled ?? false)} value={draft.vatRate ?? 7.5} onChange={(e) => setDraft({ ...draft, vatRate: Math.max(0, Math.min(100, parseFloat(e.target.value) || 0)) })} />
                  <p className="text-xs text-muted-foreground">Nigeria standard rate is 7.5%. Applied at checkout and shown as a line on receipts.</p>
                </div>
              </div>
              <div className="flex justify-end">
                <Button onClick={savePrefs}>Save preferences</Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {isOwnerOrLegacyAdmin && (
          <TabsContent value="billing">
            <BillingTab organizationName={settings.name} />
          </TabsContent>
        )}

        {isOwnerOrLegacyAdmin && (
          <TabsContent value="team">
            <TeamTab organizationName={settings.name} />
          </TabsContent>
        )}

        {showApiKeys && ( /* STEP 36k */
          <TabsContent value="api">
            <ApiKeysTab />
          </TabsContent>
        )}

        {showBranches && ( /* STEP 37d-4 */
          <TabsContent value="branches">
            <BranchesTab onSeePlans={() => setTab("billing")} onGoToTeam={() => setTab("team")} />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}

// STEP 20d: the PIN is no longer hashed in the browser or written directly.
// The database function set_my_pharmacist_pin stores it with bcrypt (Owner or
// Pharmacist only; refuses easy PINs and PINs a colleague already uses), and
// has_my_pharmacist_pin tells this screen whether a PIN exists.

function SecurityTab({ username, loginActivity }: { username: string; loginActivity: ReturnType<typeof useStore<any>> }) {
  const [oldPwd, setOldPwd] = useState("");
  const [newPwd, setNewPwd] = useState("");
  const [confirmPwd, setConfirmPwd] = useState("");
  const [show, setShow] = useState(false);
  const user = useStore((s) => s.user);
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [pinLoading, setPinLoading] = useState(false);
  const [hasPin, setHasPin] = useState<boolean | null>(null);

  useEffect(() => {
    if (!user?.organizationId || !user?.memberRole) return;
    if (!["Owner", "Pharmacist"].includes(user.memberRole)) return;
    (async () => {
      const { data, error } = await (supabase.rpc as any)("has_my_pharmacist_pin");
      if (error) { setHasPin(null); return; }
      setHasPin(data === true);
    })();
  }, [user?.organizationId, user?.memberRole]);

  const savePin = async () => {
    if (!/^\d{4}$/.test(newPin)) { toast.error("PIN must be exactly 4 digits"); return; }
    if (newPin !== confirmPin) { toast.error("PINs do not match"); return; }
    setPinLoading(true);
    try {
      const { error } = await (supabase.rpc as any)("set_my_pharmacist_pin", { p_pin: newPin });
      if (error) { toast.error("PIN not saved: " + error.message, { duration: 8000 }); return; }
      toast.success(hasPin ? "PIN updated successfully" : "PIN set successfully");
      setNewPin(""); setConfirmPin(""); setHasPin(true);
    } finally {
      setPinLoading(false);
    }
  };

  const checks = useMemo(() => ({
    length: newPwd.length >= 8,
    upper: /[A-Z]/.test(newPwd),
    number: /[0-9]/.test(newPwd),
    symbol: /[^A-Za-z0-9]/.test(newPwd),
  }), [newPwd]);
  const score = Object.values(checks).filter(Boolean).length;
  const strengthLabel = ["Too weak", "Weak", "Fair", "Good", "Strong"][score];
  const strengthColor = ["bg-destructive", "bg-destructive", "bg-warning", "bg-info", "bg-success"][score];

  const submit = () => {
    if (!oldPwd || !newPwd) { toast.error("Fill all fields"); return; }
    if (newPwd !== confirmPwd) { toast.error("Passwords do not match"); return; }
    if (score < 4) { toast.error("Password does not meet all requirements"); return; }
    const r = store.changePassword(username, oldPwd, newPwd);
    if (!r.ok) { toast.error(r.error || "Failed"); return; }
    toast.success("Password changed successfully");
    setOldPwd(""); setNewPwd(""); setConfirmPwd("");
  };

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card className="shadow-card">
        <CardContent className="space-y-3 p-4">
          <div className="flex items-center gap-2 text-sm font-medium"><KeyRound className="h-4 w-4 text-primary" /> Change Password</div>
          <p className="text-xs text-muted-foreground">Signed in as <span className="font-medium">{username || "—"}</span></p>
          <div className="space-y-2">
            <div>
              <Label className="text-xs">Current password</Label>
              <Input type={show ? "text" : "password"} value={oldPwd} onChange={(e) => setOldPwd(e.target.value)} />
            </div>
            <div>
              <Label className="text-xs">New password</Label>
              <div className="relative">
                <Input type={show ? "text" : "password"} value={newPwd} onChange={(e) => setNewPwd(e.target.value)} />
                <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground" onClick={() => setShow((s) => !s)}>
                  {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
            <div>
              <Label className="text-xs">Confirm new password</Label>
              <Input type={show ? "text" : "password"} value={confirmPwd} onChange={(e) => setConfirmPwd(e.target.value)} />
            </div>
          </div>
          <div className="space-y-2 rounded-md border bg-muted/30 p-3">
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Strength</span>
              <span className="font-medium">{newPwd ? strengthLabel : "—"}</span>
            </div>
            <div className="flex h-1.5 gap-1">
              {[0,1,2,3].map((i) => (
                <div key={i} className={`h-full flex-1 rounded ${i < score ? strengthColor : "bg-muted"}`} />
              ))}
            </div>
            <ul className="grid grid-cols-2 gap-1 pt-1 text-xs">
              <Req ok={checks.length}>At least 8 characters</Req>
              <Req ok={checks.upper}>One uppercase letter</Req>
              <Req ok={checks.number}>One number</Req>
              <Req ok={checks.symbol}>One symbol</Req>
            </ul>
          </div>
          <Button className="w-full" onClick={submit}>Update password</Button>
        </CardContent>
      </Card>

      {(user?.memberRole === "Owner" || user?.memberRole === "Pharmacist") && (
        <Card className="shadow-card">
          <CardContent className="space-y-3 p-4">
            <div className="flex items-center gap-2 text-sm font-medium">
              <KeyRound className="h-4 w-4 text-primary" /> Pharmacist Authorization PIN
            </div>
            <p className="text-xs text-muted-foreground">
              {/* STEP 36j: an API client has no Cashiers: its Pharmacists sign entries that the pharmacy's own system sends through the API */}
              {user?.isApiClient === true
                ? <>
                    {hasPin === true ? "You have a PIN set. Update it below." : "Set a 4-digit PIN to sign Poisons Register entries that your pharmacy's own system sends to PharmaGuard through the API."}
                    {" "}Avoid easy PINs like 1111 or 1234, and never share it — every entry signed with it is recorded under your name in the Poisons Register. After several wrong PINs, signing through the API is paused for a while to protect your PIN.
                  </>
                : <>
                    {hasPin === true ? "You have a PIN set. Update it below." : "Set a 4-digit PIN to authorize controlled drug sales by Cashiers."}
                    {" "}Avoid easy PINs like 1111 or 1234, and never share it — every sale you authorize is recorded under your name in the Poisons Register.
                  </>}
            </p>
            <div className="space-y-2">
              <div>
                <Label className="text-xs">{hasPin ? "New PIN" : "PIN"} (4 digits)</Label>
                <Input type="password" inputMode="numeric" maxLength={4} placeholder="••••" value={newPin} onChange={(e) => setNewPin(e.target.value.replace(/[^0-9]/g, "").slice(0, 4))} className="text-center text-xl tracking-widest" />
              </div>
              <div>
                <Label className="text-xs">Confirm PIN</Label>
                <Input type="password" inputMode="numeric" maxLength={4} placeholder="••••" value={confirmPin} onChange={(e) => setConfirmPin(e.target.value.replace(/[^0-9]/g, "").slice(0, 4))} className="text-center text-xl tracking-widest" />
              </div>
            </div>
            <Button className="w-full" onClick={savePin} disabled={pinLoading || newPin.length !== 4 || confirmPin.length !== 4}>
              {pinLoading ? "Saving…" : hasPin ? "Update PIN" : "Set PIN"}
            </Button>
          </CardContent>
        </Card>
      )}

      <Card className="shadow-card">
        <CardContent className="space-y-3 p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-medium"><Shield className="h-4 w-4 text-primary" /> Recent Login Activity</div>
            <Button size="sm" variant="outline" onClick={() => { store.clearLoginActivity(true); toast.success("Other sessions cleared"); }}>
              <LogOut className="mr-1.5 h-3.5 w-3.5" />Logout other devices
            </Button>
          </div>
          <div className="overflow-x-auto rounded-md border">
            <Table>
              <TableHeader><TableRow>
                <TableHead className="text-xs">When</TableHead>
                <TableHead className="text-xs">User</TableHead>
                <TableHead className="text-xs">Device</TableHead>
                <TableHead className="text-xs">Status</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {(loginActivity as any[]).length === 0 && (
                  <TableRow><TableCell colSpan={4} className="py-6 text-center text-xs text-muted-foreground">No login activity yet</TableCell></TableRow>
                )}
                {(loginActivity as any[]).slice(0, 15).map((l) => (
                  <TableRow key={l.id}>
                    <TableCell className="text-xs">{format(new Date(l.at), "dd MMM HH:mm")}</TableCell>
                    <TableCell className="text-xs font-medium">{l.username}</TableCell>
                    <TableCell className="text-xs text-muted-foreground truncate max-w-[180px]">{l.device}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className={l.status === "success" ? "border-success text-success" : "border-destructive text-destructive"}>{l.status}</Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function Req({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <li className={`flex items-center gap-1.5 ${ok ? "text-success" : "text-muted-foreground"}`}>
      {ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
      {children}
    </li>
  );
}

// ── shared Paystack script loader (used by both Billing and Team tabs) ────────
function usePaystack() {
  useEffect(() => {
    if (document.getElementById("paystack-script")) return;
    const script = document.createElement("script");
    script.id = "paystack-script";
    script.src = "https://js.paystack.co/v1/inline.js";
    script.async = true;
    document.body.appendChild(script);
  }, []);
}

const TIER_LABEL: Record<string, string> = { free: "Free", basic: "Basic", pro: "Pro", api_only: "API-only" }; // STEP 36f: + api_only
const UPGRADE_ORDER = ["free", "basic", "pro"];

type PlanRow = { tier: string; display_name: string; price_monthly: number; seat_price_monthly?: number | null }; // STEP 36f: + seat price
// STEP 36j: the card saved for the monthly renewal, from my_saved_card()
// (brand and last 4 digits only; the Owner only)
type SavedCard = { has_card: boolean; brand: string | null; last4: string | null };
const cardName = (c: SavedCard) => {
  const brand = c.brand ? c.brand.charAt(0).toUpperCase() + c.brand.slice(1) : "Card";
  return c.last4 ? `${brand} ending ${c.last4}` : "your saved card";
};
// STEP 37f-3d: an amount in kobo as naira, e.g. 183400 -> ₦1,834
const naira = (kobo: number) => "₦" + (kobo / 100).toLocaleString("en-NG", { maximumFractionDigits: 2 });

// ── Plan & Billing Tab ─────────────────────────────────────────────────────────
function BillingTab({ organizationName }: { organizationName: string }) {
  const user = useStore((s) => s.user);
  const plan = usePlan();
  const organizationId = user?.organizationId ?? "";
  const currentTier = plan.tier;
  // STEP 35c: the plan the pharmacy is SUBSCRIBED to (as the server has it).
  // The grace-period banner and "Retry payment" use it, so they never ask to
  // pay for "Free" even if the app has already fallen back to Free features.
  const paidTier = user?.subscriptionTier ?? "free";
  // STEP 36f: an API client pays for the API-only plan only (no Basic / Pro)
  const isApiClient = user?.isApiClient === true;
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [loadingPlans, setLoadingPlans] = useState(true);
  const [upgradingTier, setUpgradingTier] = useState<string | null>(null);
  const [payingNewCard, setPayingNewCard] = useState(false); // STEP 35c
  // STEP 35e: Cancel subscription / Keep my plan
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [subBusy, setSubBusy] = useState(false);
  // STEP 36j: is a card saved for the renewal? undefined = still checking,
  // null = could not check (then nothing is said about it)
  const [savedCard, setSavedCard] = useState<SavedCard | null | undefined>(undefined);
  // STEP 36j: true while "Pay now and save my card" is in progress (read by the
  // Paystack popup's callbacks, so a ref rather than state)
  const payingEarlyRef = useRef(false);
  // STEP 37f-3d: this month's bill, as the monthly renewal charges it (plan +
  // extra staff seats + extra branches); null = not loaded (then not shown)
  const [bill, setBill] = useState<BillingSummary | null>(null);

  usePaystack();

  const loadSavedCard = useCallback(async (): Promise<SavedCard | null> => {
    try {
      const { data, error } = await (supabase.rpc as any)("my_saved_card");
      const card = error || !data ? null : (data as SavedCard);
      setSavedCard(card);
      return card;
    } catch {
      setSavedCard(null);
      return null;
    }
  }, []);
  // again when the paid-until date changes (a payment went through)
  useEffect(() => { void loadSavedCard(); }, [loadSavedCard, user?.subscriptionExpiresAt]);
  // STEP 37f-3d: the bill again when the plan or the paid-until date changes, or a branch opens or closes
  const openBranchCount = useStore((s) => s.branches.filter((x) => x.status === "open").length);
  useEffect(() => {
    let live = true;
    if (currentTier === "free") { setBill(null); return; }
    void store.getBillingSummary().then((b) => { if (live) setBill(b); });
    return () => { live = false; };
  }, [currentTier, user?.subscriptionExpiresAt, openBranchCount]);

  useEffect(() => {
    (supabase.from as any)("plan_config")
      .select("tier, display_name, price_monthly, seat_price_monthly") // STEP 36f: + seat price
      .order("price_monthly")
      .then(({ data }: any) => { if (data) setPlans(data); setLoadingPlans(false); });
  }, []);

  const openPaystackCheckout = (checkout: { amount: number; metadata: any }, targetTier: string) => {
    // STEP 35c: paying again for the plan you are on (grace period) is a renewal, not an upgrade
    const isRenewal = targetTier === paidTier;
    const PaystackPop = (window as any).PaystackPop;
    if (!PaystackPop) { toast.error("Payment system not ready — refresh and try again"); return; }
    const handler = PaystackPop.setup({
      key: import.meta.env.VITE_PAYSTACK_PUBLIC_KEY,
      email: user?.username ?? "",
      amount: checkout.amount,
      metadata: checkout.metadata,
      callback: (response: any) => {
        toast.info(isRenewal ? "Payment received — confirming…" : "Payment received — confirming your upgrade…"); // STEP 35c
        (async () => {
          try {
            const { data: { session } } = await supabase.auth.getSession();
            if (!session) { toast.error("Session expired — please refresh"); return; }
            const res = await fetch(
              `https://wdolhvtpqrmfpbwlpbri.supabase.co/functions/v1/confirm-plan-upgrade`,
              {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "Authorization": `Bearer ${session.access_token}`,
                  "apikey": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Indkb2xodnRwcXJtZnBid2xwYnJpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA2MTE1NDQsImV4cCI6MjA5NjE4NzU0NH0.ylhGD8cNhJrkvBUDMyxw3ugSFiIWWPXPSjf6moLM0zM",
                },
                body: JSON.stringify({ reference: response.reference, org_id: organizationId }),
              }
            );
            const result = await res.json();
            if (result.success) {
              // STEP 36j: say how long the plan is now paid for and, after
              // "Pay now and save my card", whether the card was saved (Paystack
              // saves only cards that can be charged again)
              const paidEarly = payingEarlyRef.current;
              const until = result.subscription_expires_at ? ` until ${format(new Date(result.subscription_expires_at), "dd MMM yyyy")}` : "";
              void store.hydrateFromSupabase();
              const card = await loadSavedCard();
              const cardText = !paidEarly ? ""
                : card?.has_card ? ` Renewals will be charged to ${cardName(card)}.`
                : " Your card could not be saved for automatic renewals — please contact PharmaGuard NG support.";
              toast.success(isRenewal
                ? `Payment received — your ${TIER_LABEL[result.tier] ?? result.tier} plan is paid${until}.${cardText}` // STEP 35c; STEP 36j: + date, card
                : `You're now on the ${TIER_LABEL[result.tier] ?? result.tier} plan!`, { duration: 10000 });
            } else {
              toast.error(result.error || "Payment succeeded but activation failed — contact support with reference " + response.reference);
            }
          } catch {
            toast.error("Payment succeeded but confirmation failed — reference " + response.reference + ". Refresh and check status.");
          } finally {
            setUpgradingTier(null);
            setPayingNewCard(false); // STEP 35c
            payingEarlyRef.current = false; // STEP 36j
          }
        })();
      },
      onClose: () => {
        toast.info(payingEarlyRef.current
          ? "Payment cancelled — nothing was charged and no card was saved. Your plan is unchanged." // STEP 36j
          : isRenewal
          ? "Payment cancelled — this month is still unpaid." // STEP 35c
          : "Upgrade cancelled — you're still on your current plan.");
        setUpgradingTier(null);
        setPayingNewCard(false); // STEP 35c
        payingEarlyRef.current = false; // STEP 36j
      },
    });
    handler.openIframe();
  };

  // STEP 35c: { useNewCard: true } = pay with another card (Paystack popup)
  // even when a card is saved; the new card is then saved for renewals.
  const upgradeTo = async (targetTier: string, opts?: { useNewCard?: boolean }) => {
    if (!organizationId) { toast.error("Still loading — please wait a moment"); return; }
    const useNewCard = opts?.useNewCard === true;
    setUpgradingTier(targetTier);
    setPayingNewCard(useNewCard);
    const stopWaiting = () => { setUpgradingTier(null); setPayingNewCard(false); payingEarlyRef.current = false; }; // STEP 36j: + payingEarlyRef
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { toast.error("Not logged in"); stopWaiting(); return; }
      const res = await fetch(
        `https://wdolhvtpqrmfpbwlpbri.supabase.co/functions/v1/create-plan-upgrade`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${session.access_token}`,
            "apikey": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Indkb2xodnRwcXJtZnBid2xwYnJpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA2MTE1NDQsImV4cCI6MjA5NjE4NzU0NH0.ylhGD8cNhJrkvBUDMyxw3ugSFiIWWPXPSjf6moLM0zM",
          },
          body: JSON.stringify({
            org_id: organizationId,
            target_tier: targetTier,
            owner_user_id: session.user.id,
            ...(useNewCard ? { use_new_card: true } : {}), // STEP 35c
          }),
        }
      );
      const result = await res.json();
      const isRenewal = targetTier === paidTier; // STEP 35c
      if (result.status === "activated") {
        // STEP 36j: + how long the plan is now paid for
        const until = result.subscription_expires_at ? ` until ${format(new Date(result.subscription_expires_at), "dd MMM yyyy")}` : "";
        toast.success(isRenewal
          ? `Payment received — your ${TIER_LABEL[targetTier] ?? targetTier} plan is paid${until}.`
          : `You're now on the ${TIER_LABEL[targetTier] ?? targetTier} plan!`);
        void store.hydrateFromSupabase();
        void loadSavedCard(); // STEP 36j
        stopWaiting();
      } else if (result.status === "pending_payment") {
        toast.info("Completing payment now…");
        openPaystackCheckout(result.checkout, targetTier);
        // upgradingTier stays set until the popup callback/close resolves it
      } else if (result.status === "charge_failed") {
        toast.error("Card charge failed: " + (result.paystack_error || "unknown error")
          + (isRenewal ? ". You can also choose “Pay with another card”." : ""), { duration: 10000 });
        stopWaiting();
      } else {
        toast.error(result.error || "Something went wrong");
        stopWaiting();
      }
    } catch (e) {
      toast.error("Network error — please try again");
      stopWaiting();
    }
  };

  const inGrace = plan.billingStatus === "grace_period";
  const graceDaysLeft = (() => {
    if (!inGrace || !plan.gracePeriodStartedAt) return null;
    const started = new Date(plan.gracePeriodStartedAt).getTime();
    const elapsedDays = (Date.now() - started) / 86400000;
    return Math.max(0, Math.ceil(GRACE_PERIOD_DAYS - elapsedDays));
  })();

  // STEP 35e: Cancel (Owner only; the database checks it too). With paid time
  // left the plan stays until the paid-until date and nothing more is charged;
  // in the grace period (nothing paid ahead) it moves to Free at once. Not
  // offered for a plan with no paid-until date (managed by PharmaGuard).
  const cancelled = plan.cancelAtPeriodEnd;
  const paidUntil = user?.subscriptionExpiresAt ? new Date(user.subscriptionExpiresAt) : null;
  const paidTimeLeft = !!paidUntil && paidUntil.getTime() > Date.now();
  const isPaidPlan = paidTier === "basic" || paidTier === "pro" || paidTier === "api_only"; // STEP 36f: + api_only
  const showsPaidPlan = isPaidPlan && currentTier === paidTier; // the card shows the paid plan, not Free
  const showCancel = showsPaidPlan && !!paidUntil && !cancelled && (paidTimeLeft || inGrace);
  const showKeep = showsPaidPlan && cancelled && paidTimeLeft;
  const paidLabel = TIER_LABEL[paidTier] ?? paidTier;
  const paidUntilText = paidUntil ? format(paidUntil, "dd MMM yyyy") : "";
  // STEP 36j: a free start (or any plan set by PharmaGuard with a paid-until
  // date) has no saved card, so the renewal on the paid-until date cannot be
  // charged: the pharmacy would go into the grace period and then to Free.
  // Paying now (the plan it is already on) adds 30 days to the paid-until
  // date, so no paid day is lost, and the card is saved for renewals.
  const showNoCard = showsPaidPlan && paidTimeLeft && !inGrace && !cancelled && savedCard?.has_card === false;
  const showCardOnFile = showsPaidPlan && !inGrace && savedCard?.has_card === true;
  const payNowAndSaveCard = () => {
    payingEarlyRef.current = true;
    void upgradeTo(paidTier, { useNewCard: true }); // always the Paystack popup, so the card is saved
  };

  const cancelSubscription = async () => {
    setSubBusy(true);
    try {
      const { data, error } = await (supabase.rpc as any)("cancel_my_subscription");
      if (error) { toast.error(error.message || "Could not cancel the subscription"); return; }
      if (data?.status === "moved_to_free") {
        toast.success("Subscription cancelled — your pharmacy is now on the Free plan.");
      } else {
        const ends = data?.ends_at ? new Date(data.ends_at) : paidUntil;
        toast.success(`Subscription cancelled. Your ${paidLabel} plan stays until ${ends ? format(ends, "dd MMM yyyy") : "the end of the paid period"}; nothing more will be charged.`, { duration: 10000 });
      }
      void store.hydrateFromSupabase();
    } catch {
      toast.error("Network error — please try again");
    } finally {
      setSubBusy(false);
      setConfirmCancel(false);
    }
  };

  const keepPlan = async () => {
    setSubBusy(true);
    try {
      const { data, error } = await (supabase.rpc as any)("resume_my_subscription");
      if (error) { toast.error(error.message || "Could not undo the cancellation"); return; }
      const renews = data?.renews_at ? new Date(data.renews_at) : paidUntil;
      toast.success(`Cancellation undone. Your ${paidLabel} plan renews on ${renews ? format(renews, "dd MMM yyyy") : "its usual date"} as before.`);
      void store.hydrateFromSupabase();
    } catch {
      toast.error("Network error — please try again");
    } finally {
      setSubBusy(false);
    }
  };

  const currentPlanRow = plans.find((p) => p.tier === currentTier);
  // STEP 36f: an API client is offered the API-only plan only, and only when it
  // is not on it (e.g. moved to Free for not paying); other pharmacies never see it
  const upgradableTiers = isApiClient
    ? plans.filter((p) => p.tier === "api_only" && currentTier !== "api_only")
    : plans
        .filter((p) => UPGRADE_ORDER.indexOf(p.tier) > UPGRADE_ORDER.indexOf(currentTier))
        .filter((p) => p.tier !== "api_only")
        .sort((a, b) => UPGRADE_ORDER.indexOf(a.tier) - UPGRADE_ORDER.indexOf(b.tier));
  const apiPlanRow = plans.find((p) => p.tier === "api_only"); // STEP 36f
  // STEP 36f: what the Cancel box says will switch off (an API client has no Cashiers)
  const offText = isApiClient ? "the API and paid features switch off, and your Pharmacists are suspended" : "paid features switch off, and your Pharmacists and Cashiers are suspended";

  return (
    <div className="space-y-4">
      {/* STEP 35c: names the plan the pharmacy pays for (was "Free"), Retry
          pays for THAT plan (the full monthly bill: plan + any extra staff
          seats), and "Pay with another card" opens Paystack even when a card
          is saved (the banner always said "update your card"). */}
      {inGrace && (
        <div className="flex flex-col gap-3 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 sm:flex-row sm:items-start">
          <AlertTriangle className="h-4 w-4 text-red-400 shrink-0 mt-0.5" />
          <div className="flex-1 text-sm">
            <p className="font-medium text-red-300">
              We couldn't renew your {TIER_LABEL[paidTier] ?? paidTier} subscription
            </p>
            <p className="text-xs text-red-300/80 mt-0.5">
              {graceDaysLeft !== null && graceDaysLeft > 0
                ? `Your plan will be downgraded to Free in ${graceDaysLeft} day${graceDaysLeft !== 1 ? "s" : ""} unless payment succeeds.`
                : "Your plan may be downgraded to Free very soon unless payment succeeds."}
              {" "}Retry charges your saved card for this month's bill (plan + any extra staff seats and extra branches), or pay with another card.
            </p>
          </div>
          {(paidTier === "basic" || paidTier === "pro" || paidTier === "api_only") && ( /* STEP 36f: + api_only */
            <div className="flex shrink-0 flex-wrap gap-2">
              <Button
                size="sm"
                className="shrink-0 bg-red-500 hover:bg-red-400 text-white"
                onClick={() => upgradeTo(paidTier)}
                disabled={upgradingTier === paidTier}
              >
                {upgradingTier === paidTier && !payingNewCard ? "Retrying…" : "Retry payment"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="shrink-0 border-red-500/50 text-red-300 hover:bg-red-500/10"
                onClick={() => upgradeTo(paidTier, { useNewCard: true })}
                disabled={upgradingTier === paidTier}
              >
                {upgradingTier === paidTier && payingNewCard ? "Opening…" : "Pay with another card"}
              </Button>
            </div>
          )}
        </div>
      )}

      <Card className="shadow-card">
        <CardContent className="p-4 space-y-1">
          <div className="flex items-center gap-2 text-sm font-medium">
            <CreditCard className="h-4 w-4 text-primary" /> Current Plan
          </div>
          <div className="flex items-center gap-2 pt-1">
            <span className="text-xl font-bold">{currentPlanRow?.display_name ?? TIER_LABEL[currentTier] ?? currentTier}</span>
            <Badge variant="outline" className="capitalize">{currentTier === "api_only" ? "API only" : currentTier /* STEP 36f */}</Badge>
          </div>
          {currentTier !== "free" && user?.subscriptionExpiresAt && (
            <p className="text-xs text-muted-foreground">
              {inGrace ? "Payment overdue since" : cancelled ? "Cancelled — ends on" : showNoCard ? "Paid until" : "Renews on" /* STEP 35e; STEP 36j: "Paid until" when no card is saved */}{" "}
              {format(new Date(user.subscriptionExpiresAt), "dd MMM yyyy")}
              {cancelled && !inGrace ? ". Nothing more will be charged; after that date your pharmacy moves to the Free plan." : ""}
            </p>
          )}
          {/* STEP 37f-3d: the monthly bill, line by line (only a plan that renews: it has a paid-until date) */}
          {bill && paidUntil && currentTier !== "free" && (
            <div className="mt-2 max-w-md space-y-0.5 rounded-md border p-3 text-xs text-muted-foreground" data-monthly-bill>
              <div className="mb-1 font-medium text-foreground">Monthly bill</div>
              <div className="flex justify-between gap-3"><span>{currentPlanRow?.display_name ?? TIER_LABEL[currentTier] ?? currentTier} plan</span><span>{naira(bill.planKobo)}</span></div>
              {bill.extraSeats > 0 && (
                <div className="flex justify-between gap-3"><span>{bill.extraSeats} extra staff seat{bill.extraSeats === 1 ? "" : "s"} × {naira(bill.seatKobo)}</span><span>{naira(bill.extraSeats * bill.seatKobo)}</span></div>
              )}
              {bill.extraBranches > 0 && (
                <div className="flex justify-between gap-3">
                  <span>{bill.extraBranches} extra branch{bill.extraBranches === 1 ? "" : "es"}{bill.branchKobo > 0 ? ` × ${naira(bill.branchKobo)}` : ""} ({bill.openBranches} open, {bill.includedBranches} included)</span>
                  <span>{bill.branchKobo > 0 ? naira(bill.extraBranches * bill.branchKobo) : "not charged"}</span>
                </div>
              )}
              <div className="mt-1 flex justify-between gap-3 border-t pt-1 font-medium text-foreground"><span>Each month</span><span>{naira(bill.totalKobo)}</span></div>
            </div>
          )}
          {/* STEP 36j: which card the renewal is charged to */}
          {showCardOnFile && savedCard && (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <CreditCard className="h-3.5 w-3.5 shrink-0" />
              {cancelled ? `Saved card: ${cardName(savedCard)} (it will not be charged)`
                : paidUntil ? `Renewals are charged to ${cardName(savedCard)}`
                : `Saved card: ${cardName(savedCard)}. This plan is managed by PharmaGuard NG, so it is not charged automatically.` /* STEP 36j fix: no paid-until date = no renewal */}
            </p>
          )}
          {/* STEP 36j: no card saved: the renewal cannot be charged */}
          {showNoCard && (
            <div className="mt-2 flex flex-col gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-3 sm:flex-row sm:items-start">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500 mt-0.5" />
              <div className="flex-1 text-sm">
                <p className="font-medium">No card saved for renewals</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {`Your ${paidLabel} plan is paid until ${paidUntilText}. With no card saved it cannot renew by itself: on that date your pharmacy goes into a ${GRACE_PERIOD_DAYS}-day grace period, then moves to the Free plan${isApiClient ? " and the API switches off" : ""}. `}
                  {`Pay now to save your card: you pay this month's bill (plan + any extra staff seats and extra branches), and 30 days are added to ${paidUntilText}, so you keep the days you already have.`}
                </p>
              </div>
              <Button size="sm" className="shrink-0 gap-2" onClick={payNowAndSaveCard} disabled={upgradingTier !== null}>
                <CreditCard className="h-4 w-4" />
                {upgradingTier === paidTier ? "Opening…" : "Pay now and save my card"}
              </Button>
            </div>
          )}
          {currentTier === "free" && (
            <p className="text-xs text-muted-foreground">
              {isApiClient /* STEP 36f */
                ? "No active subscription — the API is switched off. Subscribe below to switch it back on."
                : "No active subscription — upgrade below to unlock more features."}
            </p>
          )}
          {/* STEP 35e: Cancel subscription / Keep my plan */}
          {(showCancel || showKeep) && (
            <div className="flex flex-wrap items-center gap-2 pt-2">
              {showKeep ? (
                <Button size="sm" onClick={keepPlan} disabled={subBusy}>
                  {subBusy ? "Saving…" : "Keep my plan"}
                </Button>
              ) : (
                <Button size="sm" variant="outline" className="text-muted-foreground" onClick={() => setConfirmCancel(true)} disabled={subBusy}>
                  {subBusy ? "Cancelling…" : "Cancel subscription"}
                </Button>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {loadingPlans ? (
        <p className="text-sm text-muted-foreground py-6 text-center">Loading plans…</p>
      ) : upgradableTiers.length === 0 ? (
        <p className="text-sm text-muted-foreground py-6 text-center">
          {isApiClient && currentTier === "api_only" /* STEP 36f */
            ? `Your API-only plan includes ${plan.staffLimit === -1 ? "unlimited" : plan.staffLimit} Pharmacist${plan.staffLimit === 1 ? "" : "s"}`
              + (apiPlanRow?.seat_price_monthly ? `; each extra Pharmacist is ₦${Number(apiPlanRow.seat_price_monthly).toLocaleString()}/month (add them in the Team tab).` : ".")
            : "You're on the highest available plan."}
        </p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {upgradableTiers.map((p) => (
            <Card key={p.tier} className="shadow-card border-primary/20">
              <CardContent className="p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold">{p.display_name}</h3>
                  <Badge variant="outline" className="capitalize">{p.tier === "api_only" ? "API only" : p.tier /* STEP 36f */}</Badge>
                </div>
                <div>
                  <span className="text-2xl font-bold">₦{Number(p.price_monthly).toLocaleString()}</span>
                  <span className="text-sm text-muted-foreground">/month</span>
                </div>
                <Button
                  className="w-full gap-2"
                  onClick={() => upgradeTo(p.tier)}
                  disabled={upgradingTier === p.tier}
                >
                  <Zap className="h-4 w-4" />
                  {upgradingTier === p.tier ? "Processing…" : p.tier === "api_only" ? `Subscribe to ${p.display_name}` : `Upgrade to ${p.display_name}` /* STEP 36f */}
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* STEP 36k: a plan with no paid-until date is managed by PharmaGuard NG and never renewed or charged */}
      {showsPaidPlan && !paidUntil ? (
        <p className="text-xs text-muted-foreground">
          This plan is managed by PharmaGuard NG: it is not renewed or charged automatically. Contact PharmaGuard NG about any change.
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          Subscriptions renew automatically every 30 days using your saved card. If a renewal charge fails,
          you'll get a {GRACE_PERIOD_DAYS}-day grace period to update payment before being moved back to Free.
          {" "}You can cancel at any time: your plan stays until the end of the period you have paid for. {/* STEP 35e */}
        </p>
      )}

      {/* STEP 35e: confirm before cancelling */}
      <AlertDialog open={confirmCancel} onOpenChange={(o) => { if (!subBusy) setConfirmCancel(o); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {inGrace ? `Cancel your ${paidLabel} subscription now?` : `Cancel your ${paidLabel} subscription?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {inGrace
                ? `No paid time is left, so your pharmacy moves to the Free plan now: ${offText} (their records are kept, and you can reactivate them if you upgrade again).` /* STEP 36f: offText */
                : `Your ${paidLabel} plan stays until ${paidUntilText}, and nothing more will be charged. After that date your pharmacy moves to the Free plan: ${offText} (their records are kept, and you can reactivate them if you upgrade again). You can undo this at any time before ${paidUntilText}. Your saved card stays on file but will not be charged.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={subBusy}>Keep my plan</AlertDialogCancel>
            <AlertDialogAction className="bg-red-600 hover:bg-red-700" disabled={subBusy} onClick={() => { void cancelSubscription(); }}>
              Cancel subscription
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ── TeamTab ───────────────────────────────────────────────────────────────────
type Member = {
  id: string;
  user_id: string | null;
  role: "Owner" | "Pharmacist" | "Cashier";
  // STEP 7: "removed" = deactivated, record kept (three-tier model).
  // "inactive" / "pending_payment" are legacy values the database still allows.
  status: "invited" | "active" | "suspended" | "removed" | "inactive" | "pending_payment";
  payment_status: "active" | "pending_payment" | "failed";
  seat_fee_paid: boolean;
  invited_email: string | null;
  can_view_margins: boolean;
  created_at: string;
};

function roleColor(role: string) {
  if (role === "Owner") return "bg-violet-500/15 text-violet-400 border-violet-500/30";
  if (role === "Pharmacist") return "bg-blue-500/15 text-blue-400 border-blue-500/30";
  return "bg-zinc-500/15 text-zinc-400 border-zinc-500/30";
}
function statusColor(status: string) {
  if (status === "active") return "bg-emerald-500/15 text-emerald-400 border-emerald-500/30";
  if (status === "invited") return "bg-amber-500/15 text-amber-400 border-amber-500/30";
  if (status === "removed") return "bg-zinc-500/15 text-zinc-400 border-zinc-500/30";
  return "bg-red-500/15 text-red-400 border-red-500/30";
}
function paymentStatusColor(status: string) {
  if (status === "active") return "bg-emerald-500/15 text-emerald-400 border-emerald-500/30";
  if (status === "pending_payment") return "bg-amber-500/15 text-amber-400 border-amber-500/30";
  return "bg-red-500/15 text-red-400 border-red-500/30";
}

function TeamTab({ organizationName }: { organizationName: string }) {
  const user = useStore((s) => s.user);
  const organizationId = user?.organizationId ?? "";
  // STEP 36f: an API client has Pharmacists only (the database refuses Cashiers there)
  const isApiClient = user?.isApiClient === true;
  const includedStaff = usePlan().staffLimit;
  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<{ text: string; signInExpired: boolean } | null>(null); // STEP 36j: why the list could not be loaded
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"Pharmacist" | "Cashier">("Pharmacist");
  const [inviting, setInviting] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<Member | null>(null);
  // FIX: seat price is no longer hardcoded — fetched from plan_config so
  // retryPayment always charges the real, current per-seat price.
  const [seatPriceKobo, setSeatPriceKobo] = useState<number | null>(null);
  // STEP 37d-4: the branches each staff member works in (shown when the
  // pharmacy has, or had, more than one branch). The Owner works in all.
  const branchInfo = useBranch();
  const showBranchCol = branchInfo.loaded && branchInfo.branches.length > 1;
  const [links, setLinks] = useState<Record<string, string[]> | null>({});
  const [branchEdit, setBranchEdit] = useState<{ member: Member; ids: string[] } | null>(null);
  const [branchSaving, setBranchSaving] = useState(false);

  usePaystack();

  const fetchMembers = async () => {
    if (!organizationId) return;
    setLoading(true);
    // STEP 36j: says why it failed (was only "Failed to load team"), with a
    // way out: "Refresh page" for an expired sign-in, otherwise "Try again"
    let error: { message?: string; code?: string } | null = null;
    try {
      const res = await (supabase.from as any)("memberships")
        .select("*")
        .eq("organization_id", organizationId)
        .order("created_at", { ascending: true });
      error = res.error;
      if (!error) { setMembers(res.data || []); setLoadError(null); }
      // STEP 37d-4: who works in which branch (only needed with several branches)
      if (!error) {
        const lr = await (supabase.from as any)("membership_branches").select("membership_id, branch_id").eq("organization_id", organizationId);
        if (lr.error) setLinks(null);
        else {
          const map: Record<string, string[]> = {};
          for (const l of (lr.data || []) as any[]) (map[l.membership_id] ||= []).push(l.branch_id);
          setLinks(map);
        }
      }
    } catch (e: any) {
      error = { message: e?.message || "Network error" };
    }
    if (error) {
      const why = explainLoadError(error);
      setLoadError(why);
      toast.error(`Could not load your team. ${why.text}`, {
        duration: 10000,
        action: why.signInExpired
          ? { label: "Refresh page", onClick: () => window.location.reload() }
          : { label: "Try again", onClick: () => { void fetchMembers(); } },
      });
    }
    setLoading(false);
  };

  // FIX: load the org's current seat price once, from its actual
  // subscription tier — used by retryPayment instead of a hardcoded value.
  const fetchSeatPrice = async () => {
    if (!organizationId) return;
    const { data: org } = await (supabase.from as any)("organizations")
      .select("subscription_tier")
      .eq("id", organizationId)
      .maybeSingle();
    if (!org?.subscription_tier) return;
    const { data: plan } = await (supabase.from as any)("plan_config")
      .select("seat_price_monthly")
      .eq("tier", org.subscription_tier)
      .maybeSingle();
    if (plan?.seat_price_monthly) {
      setSeatPriceKobo(Math.round(plan.seat_price_monthly * 100));
    }
  };

  useEffect(() => { fetchMembers(); fetchSeatPrice(); }, [organizationId]);

  const openPaystackCheckout = (
    checkout: { amount: number; metadata: any },
    membershipId: string
  ) => {
    const PaystackPop = (window as any).PaystackPop;
    if (!PaystackPop) { toast.error("Payment system not ready — refresh and try again"); return; }
    const handler = PaystackPop.setup({
      key: import.meta.env.VITE_PAYSTACK_PUBLIC_KEY,
      email: user?.email ?? inviteEmail,
      amount: checkout.amount,
      metadata: checkout.metadata,
      callback: (response: any) => {
        toast.info("Payment received — confirming and sending invite…");
        (async () => {
          try {
            const { data: { session } } = await supabase.auth.getSession();
            if (!session) { toast.error("Session expired — please refresh"); return; }
            const res = await fetch(
              `https://wdolhvtpqrmfpbwlpbri.supabase.co/functions/v1/confirm-seat-payment`,
              {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "Authorization": `Bearer ${session.access_token}`,
                  "apikey": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Indkb2xodnRwcXJtZnBid2xwYnJpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA2MTE1NDQsImV4cCI6MjA5NjE4NzU0NH0.ylhGD8cNhJrkvBUDMyxw3ugSFiIWWPXPSjf6moLM0zM",
                },
                body: JSON.stringify({ reference: response.reference, membership_id: membershipId }),
              }
            );
            const result = await res.json();
            if (result.success && result.invite_sent) {
              toast.success("Payment confirmed and invite sent!");
            } else if (result.success && !result.invite_sent) {
              toast.warning("Payment confirmed, but the invite email failed to send. Check the Team list and try resending.");
            } else {
              toast.error(result.error || "Payment succeeded but activation failed — contact support with reference " + response.reference);
            }
          } catch {
            toast.error("Payment succeeded but confirmation failed — reference " + response.reference + ". Refresh and check status.");
          } finally {
            fetchMembers();
          }
        })();
      },
      onClose: () => {
        toast.info("Payment cancelled — seat is pending until payment is completed.");
      },
    });
    handler.openIframe();
  };

  const addSeat = async () => {
    if (!inviteEmail.trim()) { toast.error("Enter an email address"); return; }
    if (!organizationId) { toast.error("Still loading — please wait a moment"); return; }
    setInviting(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { toast.error("Not logged in"); return; }
      const res = await fetch(
        `https://wdolhvtpqrmfpbwlpbri.supabase.co/functions/v1/create-staff-seat`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${session.access_token}`,
            "apikey": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Indkb2xodnRwcXJtZnBid2xwYnJpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA2MTE1NDQsImV4cCI6MjA5NjE4NzU0NH0.ylhGD8cNhJrkvBUDMyxw3ugSFiIWWPXPSjf6moLM0zM",
          },
          body: JSON.stringify({
            org_id: organizationId,
            invitee_email: inviteEmail.trim().toLowerCase(),
            role: isApiClient ? "Pharmacist" : inviteRole, // STEP 36f
            owner_user_id: session.user.id,
          }),
        }
      );
      const result = await res.json();
      if (result.status === "activated") {
        toast.success(`Seat added and activated for ${inviteEmail}`);
        setInviteEmail("");
        fetchMembers();
      } else if (result.status === "pending_payment") {
        toast.info("No saved card — completing payment now…");
        setInviteEmail("");
        fetchMembers();
        openPaystackCheckout(result.checkout, result.membership_id);
      } else if (result.status === "charge_failed") {
        toast.error("Card charge failed — seat is pending. Use retry button to complete payment.");
        setInviteEmail("");
        fetchMembers();
      } else {
        toast.error(result.error || "Something went wrong");
      }
    } catch (e) {
      toast.error("Network error — please try again");
    } finally {
      setInviting(false);
    }
  };

  // FIX: was hardcoded to amount: 200000 (₦2,000) and metadata was
  // missing invited_email/role/organization_name — meaning a successful
  // retry charge would activate the seat but the webhook would silently
  // skip sending the invite email (it requires those fields). Now pulls
  // the real seat price and passes everything the webhook needs.
  const retryPayment = (member: Member) => {
    if (!seatPriceKobo) {
      toast.error("Seat pricing not loaded yet — refresh and try again");
      return;
    }
    openPaystackCheckout(
      {
        amount: seatPriceKobo,
        metadata: {
          org_id: organizationId,
          membership_id: member.id,
          invited_email: member.invited_email,
          role: member.role,
          organization_name: organizationName,
          type: "first_seat_charge",
        },
      },
      member.id
    );
  };

  // STEP 7 FIX: these three actions used to write to the memberships
  // table directly from the browser. Since Step 4 the database blocks
  // that (it let any staff member change roles, including their own).
  // They now call secure database functions that check the caller is
  // the active Owner, refuse to touch the Owner's own record, and write
  // an audit log entry. The database's own message is shown on failure.

  const toggleMargins = async (member: Member) => {
    const next = !member.can_view_margins;
    const { error } = await (supabase.rpc as any)("set_member_margins", {
      p_membership_id: member.id,
      p_can_view: next,
    });
    if (error) {
      toast.error(error.message || "Update failed");
      return;
    }
    setMembers((prev) => prev.map((m) => m.id === member.id ? { ...m, can_view_margins: next } : m));
    toast.success(next ? "Margin access granted" : "Margin access revoked");
  };

  const toggleSuspend = async (member: Member) => {
    const newStatus: Member["status"] = member.status === "suspended" ? "active" : "suspended";
    const { error } = await (supabase.rpc as any)("set_member_status", {
      p_membership_id: member.id,
      p_status: newStatus,
    });
    if (error) {
      toast.error(error.message || "Update failed");
      return;
    }
    setMembers((prev) => prev.map((m) => m.id === member.id ? { ...m, status: newStatus } : m));
    toast.success(newStatus === "suspended" ? "Staff member suspended" : "Staff member reactivated");
  };

  // Three-tier model: an invite nobody accepted or paid for is cancelled
  // (deleted). Anyone who has accepted or been paid for is deactivated
  // ("removed") and their record is KEPT for compliance.
  const removeMember = async (member: Member) => {
    const { data, error } = await (supabase.rpc as any)("remove_member", {
      p_membership_id: member.id,
    });
    if (error) {
      toast.error(error.message || "Remove failed");
      setRemoveTarget(null);
      return;
    }
    if (data === "deleted") {
      setMembers((prev) => prev.filter((m) => m.id !== member.id));
      toast.success("Invite cancelled");
    } else {
      setMembers((prev) => prev.map((m) =>
        m.id === member.id ? { ...m, status: "removed", can_view_margins: false } : m
      ));
      toast.success("Staff member removed — access ended, records kept");
    }
    setRemoveTarget(null);
  };

  // STEP 37d-4: change the branches a Pharmacist or Cashier works in (at least
  // one open branch; the database checks it and records it in the Audit Trail)
  const branchName = (id: string) => {
    const br = branchInfo.branches.find((x) => x.id === id);
    return br ? br.name + (br.status === "closed" ? " (closed)" : "") : "a removed branch";
  };
  const openBranchesOf = (m: Member) => (links?.[m.id] || []).filter((id) => branchInfo.branches.some((x) => x.id === id && x.status === "open"));
  const saveBranches = async () => {
    if (!branchEdit || branchSaving) return;
    if (branchEdit.ids.length === 0) { toast.error("Choose at least one branch"); return; }
    setBranchSaving(true);
    try {
      const r = await store.setStaffBranches(branchEdit.member.id, branchEdit.ids);
      if (r.ok === false) { toast.error(r.error, { duration: 10000 }); return; }
      setLinks((prev) => ({ ...(prev || {}), [branchEdit.member.id]: [...branchEdit.ids] }));
      toast.success(`${branchEdit.member.invited_email || "Staff member"} now works in: ${branchEdit.ids.map(branchName).join(", ")}`);
      setBranchEdit(null);
    } finally {
      setBranchSaving(false);
    }
  };

  const removedCount = members.filter((m) => m.status === "removed").length;
  const currentCount = members.length - removedCount;

  return (
    <div className="space-y-6">
      <Card>
        <CardContent className="pt-6 space-y-4">
          <div>
            <h3 className="font-semibold text-base flex items-center gap-2">
              <Mail className="h-4 w-4 text-muted-foreground" />
              Add a Staff Seat
            </h3>
            <p className="text-sm text-muted-foreground mt-1">
              {isApiClient /* STEP 36f */
                ? `This pharmacy uses PharmaGuard through the API, so its staff are Pharmacists only: they sign Poisons Register entries sent through the API with their PIN. Your plan includes ${includedStaff === -1 ? "unlimited" : includedStaff}; each extra Pharmacist has a monthly seat fee, charged to your saved card or paid via Paystack.`
                : "A seat fee applies per staff member. You'll be charged immediately if a saved card is on file, otherwise you'll complete payment via Paystack."}
              {showBranchCol && " New staff start in the Main branch; choose their branches in the list below."/* STEP 37d-4 */}
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-3">
            <Input
              placeholder="colleague@email.com"
              type="email"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addSeat()}
              className="flex-1"
            />
            <Select value={inviteRole} onValueChange={(v) => setInviteRole(v as "Pharmacist" | "Cashier")}>
              <SelectTrigger className="w-full sm:w-[140px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="Pharmacist">Pharmacist</SelectItem>
                {!isApiClient && <SelectItem value="Cashier">Cashier</SelectItem> /* STEP 36f */}
              </SelectContent>
            </Select>
            <Button onClick={addSeat} disabled={inviting || !organizationId} className="gap-2">
              <Mail className="h-4 w-4" />
              {inviting ? "Processing…" : !organizationId ? "Loading…" : "Add Seat"}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-6">
          <h3 className="font-semibold text-base mb-4">
            Team Members ({currentCount})
            {removedCount > 0 && (
              <span className="ml-2 text-xs font-normal text-muted-foreground">
                + {removedCount} removed (records kept)
              </span>
            )}
          </h3>
          {loading ? (
            <p className="text-sm text-muted-foreground py-6 text-center">Loading team…</p>
          ) : loadError && members.length === 0 ? ( /* STEP 36j: not "No team members yet" when the list did not load */
            <div className="flex flex-col items-center gap-3 py-6 text-center">
              <p className="text-sm text-muted-foreground">Could not load your team. {loadError.text}</p>
              {loadError.signInExpired
                ? <Button size="sm" variant="outline" onClick={() => window.location.reload()}>Refresh page</Button>
                : <Button size="sm" variant="outline" onClick={() => { void fetchMembers(); }}>Try again</Button>}
            </div>
          ) : members.length === 0 ? (
            <p className="text-sm text-muted-foreground py-6 text-center">No team members yet. Add your first staff seat above.</p>
          ) : (
            <div className="rounded-lg border overflow-hidden overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/40 text-left text-muted-foreground">
                    <th className="px-4 py-3 font-medium">Email</th>
                    <th className="px-4 py-3 font-medium">Role</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    {showBranchCol && <th className="px-4 py-3 font-medium">Branches</th> /* STEP 37d-4 */}
                    <th className="px-4 py-3 font-medium">Payment</th>
                    <th className="px-4 py-3 font-medium text-center">See Margins</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {members.map((m) => (
                    <tr key={m.id} className={`border-b last:border-0 hover:bg-muted/20 ${m.status === "removed" ? "opacity-50" : ""}`}>
                      <td className="px-4 py-3 text-xs text-muted-foreground max-w-[200px] truncate">
                        {m.invited_email || m.user_id || "—"}
                      </td>
                      <td className="px-4 py-3">
                        <Badge className={`text-xs border ${roleColor(m.role)}`}>{m.role}</Badge>
                      </td>
                      <td className="px-4 py-3">
                        <Badge className={`text-xs border ${statusColor(m.status)}`}>{m.status}</Badge>
                      </td>
                      {showBranchCol && ( /* STEP 37d-4: where each person works */
                        <td className="px-4 py-3 text-xs">
                          {m.role === "Owner" ? (
                            <span className="text-muted-foreground">All branches</span>
                          ) : m.status === "removed" ? (
                            <span className="text-muted-foreground/40">—</span>
                          ) : links === null ? (
                            <span className="text-muted-foreground">Could not load</span>
                          ) : (
                            <div className="flex min-w-[10rem] flex-col items-start gap-1">
                              {(links[m.id] || []).length > 0
                                ? <span>{(links[m.id] || []).map(branchName).join(", ")}</span>
                                : null}
                              {openBranchesOf(m).length === 0 && (
                                <Badge className="border border-red-500/30 bg-red-500/15 text-[10px] text-red-400">No open branch: cannot sell</Badge>
                              )}
                              <Button variant="outline" size="sm" className="h-6 px-2 text-xs"
                                onClick={() => setBranchEdit({ member: m, ids: openBranchesOf(m) })}>
                                Change
                              </Button>
                            </div>
                          )}
                        </td>
                      )}
                      <td className="px-4 py-3">
                        {m.role === "Owner" ? (
                          <span className="text-muted-foreground/40 text-xs">—</span>
                        ) : (
                          <div className="flex items-center gap-2">
                            <Badge className={`text-xs border ${paymentStatusColor(m.payment_status ?? "active")}`}>
                              {m.payment_status === "pending_payment" ? "pending" : m.payment_status ?? "active"}
                            </Badge>
                            {m.status !== "removed" && (m.payment_status === "pending_payment" || m.payment_status === "failed") && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-6 text-xs px-2 border-amber-500/50 text-amber-400 hover:bg-amber-500/10"
                                onClick={() => retryPayment(m)}
                              >
                                Pay now
                              </Button>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-center">
                        {m.role === "Pharmacist" && m.status !== "removed" ? (
                          <button
                            onClick={() => toggleMargins(m)}
                            className="text-muted-foreground hover:text-foreground transition-colors"
                            title={m.can_view_margins ? "Revoke margin access" : "Grant margin access"}
                          >
                            {m.can_view_margins
                              ? <ToggleRight className="h-5 w-5 text-emerald-400" />
                              : <ToggleLeft className="h-5 w-5" />}
                          </button>
                        ) : (
                          <span className="text-muted-foreground/40 text-xs">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          {m.role !== "Owner" && m.status !== "removed" && (
                            <>
                              {(m.status === "active" || m.status === "suspended") && (
                                <Button variant="ghost" size="sm" className="h-7 text-xs text-muted-foreground" onClick={() => toggleSuspend(m)}>
                                  {m.status === "suspended" ? "Reactivate" : "Suspend"}
                                </Button>
                              )}
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 text-red-400 hover:text-red-300 hover:bg-red-500/10"
                                title={m.user_id ? "Remove staff member" : "Cancel invite"}
                                onClick={() => setRemoveTarget(m)}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* STEP 37d-4: choose the branches a staff member works in */}
      <Dialog open={!!branchEdit} onOpenChange={(o) => { if (!o && !branchSaving) setBranchEdit(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Branches for {branchEdit?.member.invited_email || "this staff member"}</DialogTitle></DialogHeader>
          {branchEdit && (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">
                {branchEdit.member.role === "Pharmacist"
                  ? "They see and sell the stock of these branches, read their sales and Poisons Register, and their PIN approves controlled sales only in these branches."
                  : "They sell from these branches and see only their sales."}
              </p>
              <div className="space-y-1.5">
                {branchInfo.branches.filter((x) => x.status === "open").map((br) => {
                  const on = branchEdit.ids.includes(br.id);
                  return (
                    <label key={br.id} className="flex cursor-pointer items-center gap-3 rounded-md border p-2.5 text-sm hover:bg-muted/30">
                      <input type="checkbox" className="h-4 w-4 accent-primary" checked={on}
                        onChange={() => setBranchEdit({ ...branchEdit, ids: on ? branchEdit.ids.filter((x) => x !== br.id) : [...branchEdit.ids, br.id] })} />
                      <span className="flex-1">{br.name}{br.isMain ? " (Main)" : ""}</span>
                    </label>
                  );
                })}
              </div>
              {(() => {
                const closedOnes = (links?.[branchEdit.member.id] || []).filter((id) => branchInfo.branches.some((x) => x.id === id && x.status === "closed"));
                return closedOnes.length > 0
                  ? <p className="text-xs text-muted-foreground">Closed branches cannot be chosen; saving also takes them off {closedOnes.map((id) => branchInfo.branches.find((x) => x.id === id)?.name).join(", ")}.</p>
                  : branchInfo.branches.some((x) => x.status === "closed")
                  ? <p className="text-xs text-muted-foreground">Closed branches cannot be chosen.</p>
                  : null;
              })()}
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setBranchEdit(null)} disabled={branchSaving}>Cancel</Button>
            <Button onClick={saveBranches} disabled={branchSaving || !branchEdit || branchEdit.ids.length === 0}>
              {branchSaving ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!removeTarget} onOpenChange={() => setRemoveTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {removeTarget && !removeTarget.user_id && !removeTarget.seat_fee_paid
                ? `Cancel the invite for ${removeTarget.invited_email ?? "this person"}?`
                : `Remove ${removeTarget?.invited_email ?? "this staff member"}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {removeTarget && !removeTarget.user_id && !removeTarget.seat_fee_paid
                ? "This invite has not been accepted or paid for, so it will simply be cancelled."
                : "They will lose access to this pharmacy immediately. Their record and everything they did stay in your audit trail and reports, as required for compliance. To bring them back later, add a new seat for them."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-red-600 hover:bg-red-700" onClick={() => removeTarget && removeMember(removeTarget)}>
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ── BranchesTab (STEP 37d-4) ──────────────────────────────────────────────────
// The Owner's branches. Each branch is its own premises, with its own address,
// phone and PCN premises licence (printed on its receipts, Poisons Register
// and inspection reports), its own stock and its own staff. The Owner adds a
// branch (as many open branches as the plan allows), changes a branch's
// details, and closes or reopens a branch. The Main branch always stays open,
// and its address, phone and licence are the pharmacy's (Pharmacy Details).
// The database checks every change and records it in the Audit Trail.
type BranchStaff = { id: string; role: string; status: string; label: string };
const emptyBranchForm: BranchDetails = { name: "", address: "", phone: "", premiseLicense: "", pharmacistName: "", pharmacistRegNo: "" }; // STEP 37e-4b: + pharmacist

function BranchesTab({ onSeePlans, onGoToTeam }: { onSeePlans: () => void; onGoToTeam: () => void }) {
  const b = useBranch();
  const plan = usePlan();
  const user = useStore((s) => s.user);
  const settings = useStore((s) => s.settings); // STEP 37e-4b: the Main branch's pharmacist
  const organizationId = user?.organizationId ?? "";
  const limit = plan.branchLimit; // open branches the plan allows, the Main branch included (-1 = no limit)
  const openCount = b.branches.filter((x) => x.status === "open").length;
  const atLimit = limit !== -1 && openCount >= limit;
  const overLimit = limit !== -1 && openCount > limit; // e.g. after moving to a smaller plan
  // STEP 37f-3d: a plan that sells extra branches (Plan Config price, Step 37f-3b):
  // beyond its branches, a branch is saved closed and opens once paid
  const price = plan.branchPrice;
  const sellsExtra = price != null && limit !== -1;
  const extraOpen = limit === -1 ? 0 : Math.max(0, openCount - limit);
  const [editing, setEditing] = useState<{ id: string | null; isMain: boolean; form: BranchDetails } | null>(null);
  const [saving, setSaving] = useState(false);
  const [closing, setClosing] = useState<Branch | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reloading, setReloading] = useState(false);
  // who works where (to show the staff of each branch, and who would be left
  // without an open branch when one closes); null = could not be loaded
  const [staff, setStaff] = useState<BranchStaff[] | null>([]);
  const [links, setLinks] = useState<{ membership_id: string; branch_id: string }[]>([]);
  // STEP 37f-3d: extra branches — what one more costs now, the saved card, the
  // "Pay and open" confirmation, and the branch being paid for
  const [quote, setQuote] = useState<ExtraBranchQuote | null>(null);
  const [card, setCard] = useState<SavedCard | null>(null);
  const [confirmPay, setConfirmPay] = useState<{ br: { id: string; name: string }; quote: ExtraBranchQuote | null; loading: boolean } | null>(null);
  const [payingId, setPayingId] = useState<string | null>(null);
  usePaystack();
  useEffect(() => {
    let live = true;
    if (!sellsExtra) { setQuote(null); return; }
    void store.getExtraBranchQuote().then((q) => { if (live) setQuote(q); });
    return () => { live = false; };
  }, [sellsExtra, b.branches]);
  useEffect(() => {
    let live = true;
    if (!sellsExtra) return;
    void (async () => {
      try {
        const { data, error } = await (supabase.rpc as any)("my_saved_card");
        if (live) setCard(error || !data ? null : (data as SavedCard));
      } catch { if (live) setCard(null); }
    })();
    return () => { live = false; };
  }, [sellsExtra]);

  const loadStaff = useCallback(async () => {
    if (!organizationId) return;
    try {
      const [mR, lR] = await Promise.all([
        (supabase.from as any)("memberships").select("id, role, status, invited_email, user_id").eq("organization_id", organizationId),
        (supabase.from as any)("membership_branches").select("membership_id, branch_id").eq("organization_id", organizationId),
      ]);
      if (mR.error || lR.error) { setStaff(null); return; }
      setStaff(((mR.data || []) as any[])
        .filter((m) => m.role !== "Owner" && m.status !== "removed")
        .map((m) => ({ id: m.id, role: m.role, status: m.status, label: m.invited_email || "Staff member" })));
      setLinks(lR.data || []);
    } catch {
      setStaff(null);
    }
  }, [organizationId]);
  useEffect(() => { void loadStaff(); }, [loadStaff, b.branches]);

  const staffOf = (branchId: string) => (staff || []).filter((m) => links.some((l) => l.membership_id === m.id && l.branch_id === branchId));
  // staff whose only OPEN branch is this one (closing it leaves them without a branch)
  const onlyHere = (branchId: string) => staffOf(branchId).filter((m) =>
    !links.some((l) => l.membership_id === m.id && l.branch_id !== branchId && b.branches.some((x) => x.id === l.branch_id && x.status === "open")));

  const openForm = (br: Branch | null) => setEditing(br
    ? { id: br.id, isMain: br.isMain, form: { name: br.name, address: br.address ?? "", phone: br.phone ?? "", premiseLicense: br.premiseLicense ?? "",
        // STEP 37e-4b: the Main branch's pharmacist is the pharmacy's Pharmacist-in-Charge
        pharmacistName: (br.isMain ? settings.ownerName ?? br.pharmacistName : br.pharmacistName) ?? "", pharmacistRegNo: br.pharmacistRegNo ?? "" } }
    : { id: null, isMain: false, form: { ...emptyBranchForm } });

  const save = async () => {
    if (!editing || saving) return;
    const f = editing.form;
    if (!f.name.trim()) { toast.error("Give the branch a name"); return; }
    setSaving(true);
    try {
      if (editing.id) {
        const r = await store.updateBranch(editing.id, f);
        if (r.ok === false) { toast.error(r.error, { duration: 10000 }); return; }
      } else {
        const r = await store.createBranch(f);
        if (r.ok === false) { toast.error(r.error, { duration: 10000 }); return; }
        // STEP 37f-3d: an extra branch is saved closed: pay to open it
        if (r.closed) {
          setEditing(null);
          toast.success(`${f.name.trim()} is saved (closed). Pay to open it.`, { duration: 8000 });
          void openPay({ id: r.id, name: f.name.trim() });
          return;
        }
      }
      setEditing(null);
      toast.success(editing.id ? `${f.name.trim()}: details saved` : `${f.name.trim()} added. Choose its staff in the Team tab.`, { duration: 8000 });
    } finally {
      setSaving(false);
    }
  };

  const setStatus = async (br: Branch, status: "open" | "closed") => {
    if (busyId) return;
    setBusyId(br.id);
    try {
      const r = await store.setBranchStatus(br.id, status);
      if (r.ok === false) {
        // STEP 37f-3d: reopening it makes it an extra branch: pay first
        if (status === "open" && r.needsPayment) { void openPay(br); return; }
        toast.error(r.error, { duration: 10000 });
        return;
      }
      toast.success(status === "closed"
        ? `${br.name} closed. Its records and stock are kept; you can reopen it at any time.`
        : `${br.name} reopened. Its staff can use it again.`, { duration: 8000 });
    } finally {
      setBusyId(null);
      setClosing(null);
    }
  };

  // STEP 37f-3d: "Pay and open" an extra branch. The amount is asked for again
  // (it is the days until the next billing date), shown, and only that amount
  // may be charged (create-branch-payment refuses more).
  const openPay = async (br: { id: string; name: string }) => {
    setConfirmPay({ br, quote: null, loading: true });
    const q = await store.getExtraBranchQuote();
    setConfirmPay((p) => (p && p.br.id === br.id ? { br, quote: q, loading: false } : p));
  };
  const payNow = async () => {
    const c = confirmPay;
    if (!c || !c.quote || payingId) return;
    const { br, quote: q } = c;
    if (!q.nextIsExtra) { // within the plan's branches now: reopen it for free
      setConfirmPay(null);
      await setStatus(br as Branch, "open");
      return;
    }
    setPayingId(br.id);
    const r = await store.startBranchPayment(br.id, q.amountKobo);
    if (r.status === "activated") {
      toast.success(`${br.name} is open. ${naira(r.amountKobo ?? q.amountKobo ?? 0)} was charged to ${card?.has_card ? cardName(card) : "your saved card"}; from now on ₦${(price ?? 0).toLocaleString()} a month is added to your monthly bill while it is open.`, { duration: 10000 });
      setConfirmPay(null); setPayingId(null);
      return;
    }
    if (r.status === "no_payment_needed") {
      setConfirmPay(null); setPayingId(null);
      await setStatus(br as Branch, "open");
      return;
    }
    if (r.status === "amount_changed" && r.amountKobo) {
      setConfirmPay({ br, quote: { ...q, amountKobo: r.amountKobo, days: r.days ?? q.days, billingDate: r.billingDate ?? q.billingDate }, loading: false });
      toast.info(`The amount is now ${naira(r.amountKobo)}. Check it and confirm again.`, { duration: 8000 });
      setPayingId(null);
      return;
    }
    if ((r.status === "pending_payment" || r.status === "charge_failed") && r.checkout) {
      if (r.status === "charge_failed") toast.error(`Your saved card was not charged${r.error ? `: ${r.error}` : ""}. Pay with a card instead.`, { duration: 10000 });
      setConfirmPay(null); // the Paystack window opens on its own
      openBranchPopup(br, r.checkout);
      return;
    }
    toast.error(r.error || "The payment could not be started", { duration: 10000 });
    setConfirmPay(null); // the server's answer is final: close the box (the branch stays closed)
    setPayingId(null);
  };
  const openBranchPopup = (br: { id: string; name: string }, checkout: { amount: number; metadata: Record<string, unknown> }) => {
    const PaystackPop = (window as any).PaystackPop;
    if (!PaystackPop) { toast.error("Payment system not ready — refresh and try again"); setPayingId(null); return; }
    const handler = PaystackPop.setup({
      key: import.meta.env.VITE_PAYSTACK_PUBLIC_KEY,
      email: user?.username ?? "",
      amount: checkout.amount,
      metadata: checkout.metadata,
      callback: (response: any) => {
        toast.info(`Payment received — opening ${br.name}…`);
        void (async () => {
          const c = await store.confirmBranchPayment(response.reference, br.id);
          if (c.ok === false) toast.error(`${c.error} (payment reference ${response.reference})`, { duration: 15000 });
          else toast.success(`${br.name} is open. From now on ₦${(price ?? 0).toLocaleString()} a month is added to your monthly bill while it is open.`, { duration: 10000 });
          setPayingId(null);
        })();
      },
      onClose: () => {
        toast.info(`Payment cancelled — nothing was charged and ${br.name} stays closed.`);
        setPayingId(null);
      },
    });
    handler.openIframe();
  };

  const reload = async () => {
    setReloading(true);
    const ok = await store.reloadBranches();
    setReloading(false);
    if (!ok) toast.error("The branches could not be loaded. Check the connection and try again.");
  };

  if (!b.loaded) {
    return (
      <Card className="shadow-card">
        <CardContent className="flex flex-col items-center gap-3 p-6 text-center text-sm text-muted-foreground">
          <p>The branches could not be loaded yet.</p>
          <Button size="sm" variant="outline" onClick={reload} disabled={reloading}>{reloading ? "Loading…" : "Try again"}</Button>
        </CardContent>
      </Card>
    );
  }

  const isApiClient = user?.isApiClient === true;
  const priceText = price != null ? `₦${price.toLocaleString()} a month` : ""; // STEP 37f-3d
  const limitText = limit === -1
    ? "Your plan has no limit on branches."
    : sellsExtra // STEP 37f-3d
    ? (limit <= 1 ? "Your plan includes one branch: the Main branch." : `Your plan includes ${limit} open branches: the Main branch and ${limit - 1} more.`)
      + ` ${openCount} open now${extraOpen > 0 ? ` (${extraOpen} extra)` : ""}. Each extra branch is ${priceText}.`
    : limit <= 1
    ? (isApiClient ? "Your plan has one branch: the Main branch." : "Your plan has one branch: the Main branch. More branches come with the Pro plan.")
    : `Your plan allows ${limit} open branches: the Main branch and ${limit - 1} more. ${openCount} open now.`;

  return (
    <div className="space-y-4">
      <Card className="shadow-card">
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-sm font-medium"><Store className="h-4 w-4 text-primary" /> Branches</div>
              <p className="mt-1 text-xs text-muted-foreground">
                Each branch is its own premises: its own address, phone, PCN premises licence and Superintendent Pharmacist (printed on its receipts, Poisons Register and inspection reports), its own stock and its own staff.
              </p>
              <p className="mt-1 text-xs text-muted-foreground">{limitText}</p>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              {limit !== -1 && limit <= 1 && !isApiClient && !sellsExtra && (
                <Button size="sm" variant="outline" onClick={onSeePlans}><Zap className="mr-1.5 h-4 w-4" />See plans</Button>
              )}
              {(limit === -1 || limit > 1 || sellsExtra) && ( /* STEP 37f-3d: + a plan that sells extra branches */
                <Button size="sm" onClick={() => openForm(null)} disabled={atLimit && !sellsExtra} title={atLimit && !sellsExtra ? "Your plan's branches are all open" : undefined}>
                  <Plus className="mr-1.5 h-4 w-4" />{atLimit && sellsExtra ? "Add extra branch" : "Add branch"}
                </Button>
              )}
            </div>
          </div>
          {atLimit && !overLimit && sellsExtra && ( /* STEP 37f-3d */
            <p className="text-xs text-muted-foreground" data-extra-note>
              All {limit} branch{limit === 1 ? "" : "es"} your plan includes {limit === 1 ? "is" : "are"} open. Another branch is an extra one ({priceText}): you pay for the days until your next billing date when you open it, then it is added to your monthly bill.
            </p>
          )}
          {atLimit && limit > 1 && !overLimit && !sellsExtra && (
            <p className="text-xs text-muted-foreground">All {limit} branches your plan allows are open. To add another, close one first, or contact PharmaGuard NG for more.</p>
          )}
          {overLimit && sellsExtra && ( /* STEP 37f-3d: extra branches are paid for, not a problem */
            <p className="text-xs text-muted-foreground" data-extra-note>
              {extraOpen} extra branch{extraOpen === 1 ? " is" : "es are"} open: ₦{((price ?? 0) * extraOpen).toLocaleString()} a month is added to your monthly bill. Closing a branch stops its charge from the next renewal.
            </p>
          )}
          {overLimit && !sellsExtra && (
            <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
              <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0 text-amber-500" />
              <span>Your plan allows {limit} open branch{limit === 1 ? "" : "es"}, and {openCount} are open. Close the branch{openCount - limit === 1 ? "" : "es"} you no longer use. New branches cannot be added or reopened until then.</span>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-3 md:grid-cols-2">
        {b.branches.map((br) => {
          const people = staffOf(br.id);
          const closed = br.status === "closed";
          // STEP 37e-4b: the Main branch's pharmacist is the pharmacy's Pharmacist-in-Charge
          const pharmacist = (br.isMain ? settings.ownerName?.trim() || br.pharmacistName : br.pharmacistName) || "";
          return (
            <Card key={br.id} className={`shadow-card ${closed ? "opacity-70" : ""}`}>
              <CardContent className="space-y-2 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Building2 className="h-4 w-4 shrink-0 text-primary" />
                  <span className="font-semibold">{br.name}</span>
                  {br.isMain && <Badge variant="outline" className="text-[10px]">Main</Badge>}
                  <Badge variant="outline" className={closed ? "border-muted-foreground/40 text-muted-foreground" : "border-success text-success"}>{closed ? "Closed" : "Open"}</Badge>
                </div>
                <div className="space-y-1 text-xs text-muted-foreground">
                  <p className="flex items-start gap-1.5"><MapPin className="mt-px h-3.5 w-3.5 shrink-0" /><span>{br.address || "No address yet"}</span></p>
                  <p className="flex items-start gap-1.5"><Phone className="mt-px h-3.5 w-3.5 shrink-0" /><span>{br.phone || "No phone yet"}</span></p>
                  <p className="flex items-start gap-1.5">
                    <FileCheck2 className="mt-px h-3.5 w-3.5 shrink-0" />
                    {br.premiseLicense
                      ? <span>PCN premises licence: <span className="font-medium text-foreground">{br.premiseLicense}</span></span>
                      : <span className="text-amber-600 dark:text-amber-400">No PCN premises licence yet: add it, it prints on this branch's receipts, register and reports</span>}
                  </p>
                  {/* STEP 37e-4b: the branch's Superintendent Pharmacist */}
                  <p className="flex items-start gap-1.5">
                    <User className="mt-px h-3.5 w-3.5 shrink-0" />
                    {pharmacist
                      ? <span>Superintendent Pharmacist: <span className="font-medium text-foreground">{pharmacist}</span>{br.pharmacistRegNo ? <> · PCN Reg No: <span className="font-medium text-foreground">{br.pharmacistRegNo}</span></> : " · no PCN Reg No yet"}</span>
                      : <span className="text-amber-600 dark:text-amber-400">No Superintendent Pharmacist yet: add the pharmacist in charge of this branch, it prints on its Poisons Register</span>}
                  </p>
                  <p className="flex items-start gap-1.5">
                    <Users className="mt-px h-3.5 w-3.5 shrink-0" />
                    <span>
                      {staff === null ? "Staff could not be loaded"
                        : people.length === 0 ? "No staff yet (the Owner works in every branch)"
                        : `${people.length} staff: ${people.map((m) => m.label).join(", ")}`}
                      {" "}<button type="button" className="text-primary underline-offset-2 hover:underline" onClick={onGoToTeam}>Change in Team</button>
                    </span>
                  </p>
                  {br.isMain && <p className="pl-5">Its address, phone, licence and Superintendent Pharmacist are also your pharmacy's (Pharmacy Details: Pharmacist-in-Charge). It always stays open.</p>} {/* STEP 37e-4b: + pharmacist */}
                  {closed && <p className="pl-5">Closed: its sales, Poisons Register and stock are kept. Nobody can sell from it or change its stock until it is reopened.</p>}
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button size="sm" variant="outline" onClick={() => openForm(br)}><Pencil className="mr-1.5 h-3.5 w-3.5" />Edit details</Button>
                  {!br.isMain && (closed
                    ? atLimit && sellsExtra /* STEP 37f-3d: an extra branch opens once paid */
                      ? <Button size="sm" onClick={() => openPay(br)} disabled={payingId === br.id || !!confirmPay}>
                          <CreditCard className="mr-1.5 h-3.5 w-3.5" />{payingId === br.id ? "Paying…" : `Pay and open${quote?.amountKobo ? ` (${naira(quote.amountKobo)})` : ""}`}
                        </Button>
                      : <Button size="sm" variant="outline" onClick={() => setStatus(br, "open")} disabled={busyId === br.id || atLimit}
                        title={atLimit ? "Your plan's branches are all open: close another first" : undefined}>
                        <RotateCcw className="mr-1.5 h-3.5 w-3.5" />{busyId === br.id ? "Reopening…" : "Reopen"}
                      </Button>
                    : <Button size="sm" variant="ghost" className="text-red-500 hover:bg-red-500/10 hover:text-red-500" onClick={() => setClosing(br)} disabled={busyId === br.id}>
                        <Ban className="mr-1.5 h-3.5 w-3.5" />Close branch
                      </Button>)}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* add a branch / change a branch's details */}
      <Dialog open={!!editing} onOpenChange={(o) => { if (!o && !saving) setEditing(null); }}>
        {/* STEP 37e-4b: taller with the pharmacist's fields, so it scrolls on a short phone screen */}
        <DialogContent className="max-h-[90vh] max-w-lg grid-cols-[minmax(0,1fr)] overflow-y-auto">
          <DialogHeader><DialogTitle>{editing?.id ? `Edit ${editing.form.name || "branch"}` : "Add a branch"}</DialogTitle></DialogHeader>
          {editing && (
            <div className="space-y-3">
              <div><Label>Branch name *</Label>
                <Input value={editing.form.name} maxLength={100} placeholder="e.g. Ikeja branch"
                  onChange={(e) => setEditing({ ...editing, form: { ...editing.form, name: e.target.value } })} /></div>
              <div><Label>Address</Label>
                <Textarea rows={2} value={editing.form.address} maxLength={500}
                  onChange={(e) => setEditing({ ...editing, form: { ...editing.form, address: e.target.value } })} /></div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div><Label>Phone</Label>
                  <Input value={editing.form.phone} maxLength={50}
                    onChange={(e) => setEditing({ ...editing, form: { ...editing.form, phone: e.target.value } })} /></div>
                <div><Label>PCN premises licence</Label>
                  <Input value={editing.form.premiseLicense} maxLength={100}
                    onChange={(e) => setEditing({ ...editing, form: { ...editing.form, premiseLicense: e.target.value } })} /></div>
              </div>
              {/* STEP 37e-4b: the pharmacist in charge of this branch */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div><Label>Superintendent Pharmacist</Label>
                  <Input value={editing.form.pharmacistName} maxLength={120} placeholder="e.g. Pharm. Bola Adewale"
                    onChange={(e) => setEditing({ ...editing, form: { ...editing.form, pharmacistName: e.target.value } })} /></div>
                <div><Label>Their PCN Reg No</Label>
                  <Input value={editing.form.pharmacistRegNo} maxLength={40}
                    onChange={(e) => setEditing({ ...editing, form: { ...editing.form, pharmacistRegNo: e.target.value } })} /></div>
              </div>
              {/* STEP 37f-3d: a new branch beyond the plan is an extra one */}
              {!editing.id && atLimit && sellsExtra && (
                <div className="flex items-start gap-2 rounded-md border border-primary/30 bg-primary/5 p-3 text-xs" data-extra-form>
                  <CreditCard className="mt-px h-3.5 w-3.5 shrink-0 text-primary" />
                  <span>
                    This will be an extra branch: {priceText}. It is saved closed; then you pay
                    {quote?.amountKobo ? ` ${naira(quote.amountKobo)} for ${quote.days} day${quote.days === 1 ? "" : "s"}` : " for the days until your next billing date"} to open it,
                    and after that {priceText} is added to your monthly bill while it is open.
                  </span>
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                {editing.isMain
                  ? "These are also your pharmacy's address, phone, licence and Pharmacist-in-Charge (Pharmacy Details): changing them here changes them there too."
                  : editing.id
                  ? "The licence prints on this branch's receipts, Poisons Register and inspection reports; the Superintendent Pharmacist (the pharmacist in charge of this branch) on its Poisons Register."
                  : "Each branch needs its own PCN premises licence and its own Superintendent Pharmacist. You can add them now or later. After adding the branch, choose its staff in the Team tab; its stock starts at 0."}
              </p>
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setEditing(null)} disabled={saving}>Cancel</Button>
            <Button onClick={save} disabled={saving || !editing?.form.name.trim()}>
              {saving ? "Saving…" : editing?.id ? "Save changes" : atLimit && sellsExtra ? "Add and pay" : "Add branch" /* STEP 37f-3d */}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* STEP 37f-3d: confirm the payment for an extra branch (the amount, what follows, the card) */}
      <AlertDialog open={!!confirmPay} onOpenChange={(o) => { if (!o && !payingId) setConfirmPay(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmPay?.quote && !confirmPay.quote.nextIsExtra ? `Reopen ${confirmPay.br.name}?` : `Open ${confirmPay?.br.name} as an extra branch?`}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground" data-pay-dialog>
                {confirmPay?.loading ? <p>Working out the amount…</p>
                  : !confirmPay?.quote || (confirmPay.quote.nextIsExtra && (!confirmPay.quote.sellsExtra || !confirmPay.quote.amountKobo))
                  ? <p>The amount could not be worked out. Close this and try again.</p>
                  : !confirmPay.quote.nextIsExtra
                  ? <p>It is within your plan's branches now, so reopening it costs nothing.</p>
                  : <>
                      <p>Your plan includes {confirmPay.quote.included} open branch{confirmPay.quote.included === 1 ? "" : "es"}, and {confirmPay.quote.open} {confirmPay.quote.open === 1 ? "is" : "are"} open. {confirmPay.br.name} would be an extra one: <span className="font-medium text-foreground">₦{(confirmPay.quote.priceMonthly ?? 0).toLocaleString()} a month</span>.</p>
                      <p>
                        Today: <span className="font-medium text-foreground">{naira(confirmPay.quote.amountKobo!)}</span> for {confirmPay.quote.days} day{confirmPay.quote.days === 1 ? "" : "s"}
                        {confirmPay.quote.billingDate && new Date(confirmPay.quote.billingDate).getTime() > Date.now()
                          ? `, until your next billing date (${format(new Date(confirmPay.quote.billingDate), "dd MMM yyyy")})` : ""}.
                        {" "}After that, ₦{(confirmPay.quote.priceMonthly ?? 0).toLocaleString()} is added to your monthly bill while it is open. Closing it stops the charge from the next renewal.
                      </p>
                      <p>{card?.has_card ? `Your saved card (${cardName(card)}) is charged now.` : "You pay by card in the Paystack window."}</p>
                    </>}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={!!payingId}>Not now</AlertDialogCancel>
            <AlertDialogAction disabled={!!payingId || !confirmPay?.quote || confirmPay.loading || (confirmPay.quote.nextIsExtra && (!confirmPay.quote.sellsExtra || !confirmPay.quote.amountKobo))}
              onClick={(e: React.MouseEvent) => { e.preventDefault(); void payNow(); }}>
              {payingId ? "Paying…" : confirmPay?.quote && !confirmPay.quote.nextIsExtra ? "Reopen" : confirmPay?.quote?.amountKobo ? `Pay ${naira(confirmPay.quote.amountKobo)} and open` : "Pay and open"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* confirm before closing a branch */}
      <AlertDialog open={!!closing} onOpenChange={(o) => { if (!o && !busyId) setClosing(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Close {closing?.name}?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>Its sales, Poisons Register entries and stock are kept, and you can reopen it at any time. While it is closed, nobody can sell from it or change its stock, and its staff cannot use it.</p>
                <p>Its stock stays recorded under it and still counts in the "All branches" totals.</p>
                {closing && onlyHere(closing.id).length > 0 && (
                  <p className="font-medium text-amber-600 dark:text-amber-400">
                    {onlyHere(closing.id).map((m) => m.label).join(", ")} work{onlyHere(closing.id).length === 1 ? "s" : ""} only in this branch and will not be able to sell until you add them to another branch in Team.
                  </p>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={!!busyId}>Keep it open</AlertDialogCancel>
            <AlertDialogAction className="bg-red-600 hover:bg-red-700" disabled={!!busyId}
              onClick={(e: React.MouseEvent) => { e.preventDefault(); if (closing) void setStatus(closing, "closed"); }}>
              {busyId ? "Closing…" : "Close branch"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
