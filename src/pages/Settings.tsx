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
import { store, useStore, usePlan, GRACE_PERIOD_DAYS, explainLoadError } from "@/lib/store"; // STEP 35c: one grace-period length; STEP 36j: explainLoadError
import { toast } from "sonner";
import { Building2, Upload, ImageIcon, User, Shield, FileCheck2, KeyRound, LogOut, CheckCircle2, XCircle, Eye, EyeOff, Users, Mail, Trash2, ToggleLeft, ToggleRight, CreditCard, AlertTriangle, Zap, Check } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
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
      : "details";

  useEffect(() => {
    setDraft(normalize(settings));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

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

  const saveBranding = () => {
    const payload = {
      ...draft,
      logo: draft.logo ?? "",
      ownerPhoto: draft.ownerPhoto ?? "",
    };
    store.updateSettings(payload);
    toast.success("Branding saved");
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
        <p className="text-sm text-muted-foreground">Manage pharmacy details, branding, security and compliance preferences</p>
      </div>

      <Tabs defaultValue={initialTab}>
        <TabsList className="flex flex-wrap h-auto">
          <TabsTrigger value="details"><Building2 className="mr-1.5 h-4 w-4" />Pharmacy Details</TabsTrigger>
          <TabsTrigger value="branding"><ImageIcon className="mr-1.5 h-4 w-4" />Branding & Logo</TabsTrigger>
          <TabsTrigger value="security"><Shield className="mr-1.5 h-4 w-4" />Security & Account</TabsTrigger>
          <TabsTrigger value="compliance"><FileCheck2 className="mr-1.5 h-4 w-4" />Reports & Compliance</TabsTrigger>
          {isOwnerOrLegacyAdmin && (
            <TabsTrigger value="billing"><CreditCard className="mr-1.5 h-4 w-4" />Plan & Billing</TabsTrigger>
          )}
          {isOwnerOrLegacyAdmin && (
            <TabsTrigger value="team"><Users className="mr-1.5 h-4 w-4" />Team</TabsTrigger>
          )}
          {showApiKeys && ( /* STEP 36k */
            <TabsTrigger value="api"><KeyRound className="mr-1.5 h-4 w-4" />API Keys</TabsTrigger>
          )}
        </TabsList>

        <TabsContent value="details">
          <Card className="shadow-card">
            <CardContent className="space-y-3 p-4">
              <div className="flex items-center gap-2 pb-2 text-sm font-medium"><Building2 className="h-4 w-4 text-primary" /> Pharmacy Details</div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="md:col-span-2"><Label>Pharmacy name</Label><Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></div>
                <div className="md:col-span-2"><Label>Address</Label><Textarea rows={2} value={draft.address} onChange={(e) => setDraft({ ...draft, address: e.target.value })} /></div>
                <div><Label>Phone</Label><Input value={draft.phone} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} /></div>
                <div><Label>Email</Label><Input value={draft.email || ""} onChange={(e) => setDraft({ ...draft, email: e.target.value })} /></div>
                <div className="md:col-span-2"><Label>Premise / PCN License</Label><Input value={draft.premiseLicense || ""} onChange={(e) => setDraft({ ...draft, premiseLicense: e.target.value })} /></div>
              </div>
              <div className="flex justify-end">
                <Button onClick={() => { store.updateSettings(draft); toast.success("Pharmacy details saved"); }}>Save changes</Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="branding">
          <div className="grid gap-4 md:grid-cols-2">
            <Card className="shadow-card">
              <CardContent className="space-y-3 p-4">
                <div className="flex items-center gap-2 pb-1 text-sm font-medium">
                  <ImageIcon className="h-4 w-4 text-primary" /> Pharmacy Logo
                </div>
                <p className="text-xs text-muted-foreground">Square image. Shown in sidebar, dashboard header, and printed receipts.</p>
                <div className="flex items-center gap-4">
                  {draft.logo
                    ? <img src={draft.logo} alt="logo" className="h-24 w-24 rounded-lg object-cover border bg-white" />
                    : <div className="flex h-24 w-24 items-center justify-center rounded-lg border bg-muted text-muted-foreground"><ImageIcon className="h-8 w-8" /></div>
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
                <div className="flex items-center gap-4">
                  {draft.ownerPhoto
                    ? <img src={draft.ownerPhoto} alt="owner" className="h-24 w-24 rounded-full object-cover border" />
                    : <div className="flex h-24 w-24 items-center justify-center rounded-full border bg-muted text-muted-foreground"><User className="h-8 w-8" /></div>
                  }
                  <div className="space-y-2 flex-1">
                    <Input placeholder="Pharmacist name" value={draft.ownerName || ""} onChange={(e) => setDraft({ ...draft, ownerName: e.target.value })} />
                    <input ref={ownerRef} type="file" accept="image/*" className="hidden" onChange={(e) => uploadOwnerPhoto(e.target.files?.[0])} />
                    <div className="flex gap-2">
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
          <div className="mt-3 flex justify-end">
            <Button onClick={saveBranding}>Save branding</Button>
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
              {" "}Retry charges your saved card for this month's bill (plan + any extra staff seats), or pay with another card.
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
                  {`Pay now to save your card: you pay this month's bill (plan + any extra staff seats), and 30 days are added to ${paidUntilText}, so you keep the days you already have.`}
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
