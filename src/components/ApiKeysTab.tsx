// =====================================================================
// src/components/ApiKeysTab.tsx
//
// STEP 36k: Settings > API Keys. The pharmacy's Owner manages its own API
// keys (until now only PharmaGuard NG could make one, from the Admin page):
//   * the list: name, first 12 characters, permissions, created, last used,
//     active / revoked (never the key itself)
//   * Create key: the database makes the key (create_my_api_key) and returns
//     it ONCE; it is shown in a box that cannot be closed until the Owner
//     confirms it has been saved, then it is gone from the page
//   * Revoke: after a confirmation; the key stops working at once
// Everything is checked again by the database (Step 36k): Owner only, the
// plan must include the API, PharmaGuard NG must have switched the API on,
// at most 5 active keys, at most 10 new keys a day.
// STEP 37f-1c: which branch each key works for. For now every key works for
// the Main branch (a key with no branch set = the Main branch): what it sends
// is recorded there, the stock it reads and changes is the Main branch's, and
// a pharmacist's PIN sent with it must be the Owner's or that of a pharmacist
// who works in the Main branch (database, Step 37f-1a). Shown when the
// pharmacy has, or had, more than one branch (or a key is set to another
// branch); with one branch nothing changes on this page.
// =====================================================================
import { useCallback, useEffect, useState, type MouseEvent } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { toast } from "sonner";
import { format } from "date-fns";
import { KeyRound, Plus, Copy, Check, AlertTriangle, RefreshCw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { explainLoadError, useStore } from "@/lib/store";   // STEP 37f-1c: + useStore
import { ALL_SCOPES, SCOPE_INFO, type ApiScope } from "@/lib/apiKeyUtils";

type KeyRow = {
  id: string;
  name: string;
  key_start: string;
  scopes: string[];
  status: "active" | "revoked" | "off";
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  made_by_you: boolean;
  branch?: string | null;       // STEP 37f-1c: the branch the key works for (Step 37f-1a)
  branch_is_main?: boolean;     // STEP 37f-1c
};
type MyApiKeys = {
  allowed: boolean;
  reason?: string;
  api_on?: boolean;
  plan_has_api?: boolean;
  can_create?: boolean;
  cannot_create_reason?: string | null;
  active_keys?: number;
  max_active_keys?: number;
  monthly_quota?: number | null;
  used_this_month?: number;
  keys?: KeyRow[];
};
type NewKey = { id: string; name: string; key: string; key_start: string; scopes: string[] };

const MAX_NAME = 60;
const when = (iso: string | null | undefined, pattern: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : format(d, pattern);
};
const scopeLabel = (s: string) => SCOPE_INFO[s as ApiScope]?.label ?? s;
// STEP 37f-1c: "Main branch", or the Main branch's own name with "(Main branch)"
const mainBranchName = (name?: string | null) =>
  !name ? "Main branch" : /\bmain\b/i.test(name) ? name : `${name} (Main branch)`;
const worksIn = (k: KeyRow) =>
  k.branch_is_main === false && k.branch ? k.branch : mainBranchName(k.branch);

export function ApiKeysTab() {
  const [data, setData] = useState<MyApiKeys | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<{ text: string; signInExpired: boolean } | null>(null);

  // create
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<ApiScope[]>([]);
  const [creating, setCreating] = useState(false);
  // the new key, shown once
  const [newKey, setNewKey] = useState<NewKey | null>(null);
  const [savedIt, setSavedIt] = useState(false);
  const [copied, setCopied] = useState(false);
  // revoke
  const [revokeTarget, setRevokeTarget] = useState<KeyRow | null>(null);
  const [revoking, setRevoking] = useState(false);
  // STEP 37f-1c: the pharmacy has, or had, more than one branch
  const severalBranches = useStore((s) => s.branches.length > 1);
  const mainName = useStore((s) => s.branches.find((b) => b.isMain)?.name);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data: res, error } = await (supabase.rpc as any)("my_api_keys");
      if (error) {
        setLoadError(explainLoadError(error));
      } else {
        setData(res as MyApiKeys);
        setLoadError(null);
      }
    } catch (e: any) {
      setLoadError(explainLoadError({ message: e?.message || "Network error" }));
    }
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const openCreate = () => {
    setName("");
    setScopes([]);
    setCreateOpen(true);
  };
  const toggleScope = (s: ApiScope) =>
    setScopes((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]));

  const trimmedName = name.replace(/\s+/g, " ").trim();
  const canSubmit = trimmedName.length > 0 && trimmedName.length <= MAX_NAME && scopes.length > 0 && !creating;

  const create = async () => {
    if (!canSubmit) return;
    setCreating(true);
    try {
      const { data: res, error } = await (supabase.rpc as any)("create_my_api_key", { p_name: trimmedName, p_scopes: scopes });
      if (error) {
        const why = explainLoadError(error);
        toast.error(why.signInExpired ? why.text : (error.message || "The key could not be created."), { duration: 10000 });
        return;
      }
      setCreateOpen(false);
      setSavedIt(false);
      setCopied(false);
      setNewKey(res as NewKey);
      void load();
    } catch (e: any) {
      toast.error(`The key could not be created. ${explainLoadError({ message: e?.message || "Network error" }).text}`);
    } finally {
      setCreating(false);
    }
  };

  const copyKey = async () => {
    if (!newKey) return;
    try {
      await navigator.clipboard.writeText(newKey.key);
      setCopied(true);
      toast.success("Key copied");
    } catch {
      toast.error("Could not copy automatically — select the key and copy it (Ctrl+C).");
    }
  };
  // the key box closes only once the Owner says the key is saved
  const closeNewKey = () => {
    if (!savedIt) return;
    setNewKey(null);
    setSavedIt(false);
    setCopied(false);
  };

  const revoke = async () => {
    if (!revokeTarget) return;
    setRevoking(true);
    try {
      const { data: res, error } = await (supabase.rpc as any)("revoke_my_api_key", { p_key_id: revokeTarget.id });
      if (error) {
        const why = explainLoadError(error);
        toast.error(why.signInExpired ? why.text : (error.message || "The key could not be revoked."), { duration: 10000 });
        return;
      }
      toast.success(res?.status === "already_revoked"
        ? `"${revokeTarget.name}" was already revoked.`
        : `"${revokeTarget.name}" is revoked — it no longer works.`);
      setRevokeTarget(null);
      void load();
    } catch (e: any) {
      toast.error(`The key could not be revoked. ${explainLoadError({ message: e?.message || "Network error" }).text}`);
    } finally {
      setRevoking(false);
    }
  };

  if (loading && !data && !loadError) {
    return <p className="py-6 text-center text-sm text-muted-foreground">Loading API keys…</p>;
  }
  if (loadError && !data) {
    return (
      <div className="flex flex-col items-center gap-3 py-6 text-center">
        <p className="text-sm text-muted-foreground">Could not load your API keys. {loadError.text}</p>
        {loadError.signInExpired
          ? <Button size="sm" variant="outline" onClick={() => window.location.reload()}>Refresh page</Button>
          : <Button size="sm" variant="outline" onClick={() => { void load(); }}>Try again</Button>}
      </div>
    );
  }
  if (!data || !data.allowed) {
    return <p className="py-6 text-center text-sm text-muted-foreground">{data?.reason ?? "Only the pharmacy's Owner can manage API keys."}</p>;
  }

  const keys = data.keys ?? [];
  const quota = data.monthly_quota;
  const otherBranchKey = keys.some((k) => k.branch_is_main === false);   // STEP 37f-1c: a key set to another branch
  const showBranch = severalBranches || otherBranchKey;                   // STEP 37f-1c
  return (
    <div className="space-y-4">
      <Card className="shadow-card">
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-sm font-medium"><KeyRound className="h-4 w-4 text-primary" /> API Keys</div>
              <p className="mt-1 max-w-2xl text-xs text-muted-foreground">
                A key lets your pharmacy's own system (for example your till or pharmacy software) connect to PharmaGuard NG.
                Give each system its own key, so you can revoke one without stopping the others. Treat a key like a password.
              </p>
              {showBranch && (   /* STEP 37f-1c */
                <p className="mt-1 max-w-2xl text-xs text-muted-foreground" data-branch-note>
                  {otherBranchKey ? (
                    <>Each key works for the branch shown under its name: sales and Poisons Register entries sent with it are
                      recorded there, and the stock it reads and changes is that branch's. A pharmacist's PIN sent with a key must be
                      yours or that of a pharmacist who works in that branch. New keys work for
                      your <span className="font-medium text-foreground">{mainBranchName(mainName)}</span>.</>
                  ) : (
                    <>Every key works for your <span className="font-medium text-foreground">{mainBranchName(mainName)}</span>: sales and
                      Poisons Register entries sent with it are recorded there, and the stock it reads and changes is that branch's.
                      A pharmacist's PIN sent with a key must be yours or that of a pharmacist who works in the Main branch.</>
                  )}
                </p>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="ghost" onClick={() => { void load(); }} disabled={loading}>
                <RefreshCw className={`mr-1.5 h-4 w-4 ${loading ? "animate-spin" : ""}`} />Refresh
              </Button>
              <Button size="sm" className="gap-1.5" onClick={openCreate} disabled={!data.can_create}>
                <Plus className="h-4 w-4" />Create key
              </Button>
            </div>
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
            <span>Active keys: <span className="font-medium text-foreground">{data.active_keys ?? 0} of {data.max_active_keys ?? 5}</span></span>
            <span>
              API requests this month: <span className="font-medium text-foreground">
                {(data.used_this_month ?? 0).toLocaleString()}{quota ? ` of ${Number(quota).toLocaleString()}` : ""}
              </span>
            </span>
          </div>
          {!data.can_create && data.cannot_create_reason && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
              <span>{data.cannot_create_reason}</span>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="shadow-card">
        <CardContent className="p-0">
          {keys.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">No API keys yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                    <th className="px-4 py-3 font-medium">Name</th>
                    <th className="px-4 py-3 font-medium">Key</th>
                    <th className="px-4 py-3 font-medium">Permissions</th>
                    <th className="px-4 py-3 font-medium">Created</th>
                    <th className="px-4 py-3 font-medium">Last used</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {keys.map((k) => (
                    <tr key={k.id} className={`border-b align-top last:border-0 ${k.status === "revoked" ? "opacity-60" : ""}`}>
                      <td className="px-4 py-3">
                        <div className="font-medium">{k.name}</div>
                        {k.made_by_you && <div className="text-xs text-muted-foreground">Created by you</div>}
                        {showBranch && <div className="text-xs text-muted-foreground" data-works-in>Works in: {worksIn(k)}</div>}   {/* STEP 37f-1c */}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-xs" title="Only the start of the key is kept for you to tell keys apart">{k.key_start}…</td>
                      <td className="px-4 py-3 text-xs"><div className="min-w-[12rem] max-w-[22rem]">{k.scopes.map(scopeLabel).join(", ")}</div></td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs">{when(k.created_at, "dd MMM yyyy")}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs">{k.last_used_at ? when(k.last_used_at, "dd MMM yyyy HH:mm") : <span className="text-muted-foreground">Never</span>}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs">
                        {k.status === "active" && <Badge variant="outline" className="border-emerald-500/30 bg-emerald-500/15 text-emerald-400">Active</Badge>}
                        {k.status === "revoked" && <span className="text-muted-foreground">Revoked {when(k.revoked_at, "dd MMM yyyy")}</span>}
                        {k.status === "off" && <span className="text-amber-500" title="Switched off by PharmaGuard NG">Switched off</span>}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        {k.status !== "revoked" && (
                          <Button size="sm" variant="outline" className="text-red-400 hover:text-red-300" onClick={() => setRevokeTarget(k)}>Revoke</Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Create key */}
      <Dialog open={createOpen} onOpenChange={(o) => { if (!creating) setCreateOpen(o); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>Create an API key</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label className="text-xs">Name</Label>
              <Input value={name} maxLength={MAX_NAME} placeholder="For example: Main till" onChange={(e) => setName(e.target.value)} />
              <p className="text-xs text-muted-foreground">The system that will use it, so you can tell your keys apart.</p>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Permissions — tick only what that system needs</Label>
              <div className="max-h-72 space-y-1 overflow-y-auto rounded-md border p-2">
                {ALL_SCOPES.map((s) => {
                  const info = SCOPE_INFO[s];
                  return (
                    <label key={s} className={`flex cursor-pointer items-start gap-2 rounded px-2 py-1.5 hover:bg-muted/40 ${info.sensitive ? "bg-amber-500/5" : ""}`}>
                      <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={scopes.includes(s)} onChange={() => toggleScope(s)} aria-label={info.label} />
                      <span>
                        <span className={`text-sm ${info.sensitive ? "text-amber-500" : ""}`}>{info.label}</span>
                        <span className="block text-xs text-muted-foreground">{info.hint}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
            {showBranch && (   /* STEP 37f-1c */
              <p className="text-xs text-muted-foreground" data-create-branch>
                The key will work for your {mainBranchName(mainName)}.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)} disabled={creating}>Cancel</Button>
            <Button onClick={() => { void create(); }} disabled={!canSubmit}>{creating ? "Creating…" : "Create the key"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* The new key, shown once */}
      <Dialog open={newKey !== null} onOpenChange={(o) => { if (!o) closeNewKey(); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>Your new key: {newKey?.name}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
              <span>This is the only time the full key is shown. Copy it now and paste it into your system's settings. If it is lost, revoke it and create a new one.</span>
            </div>
            <div className="flex items-center gap-2">
              <code className="flex-1 select-all break-all rounded-md border bg-muted/40 px-3 py-2 font-mono text-sm" data-new-key>{newKey?.key}</code>
              <Button size="sm" variant="outline" className="shrink-0 gap-1.5" onClick={() => { void copyKey(); }}>
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}{copied ? "Copied" : "Copy"}
              </Button>
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" className="h-4 w-4 accent-primary" checked={savedIt} onChange={(e) => setSavedIt(e.target.checked)} aria-label="I have saved the key" />
              I have saved the key somewhere safe
            </label>
          </div>
          <DialogFooter>
            <Button onClick={closeNewKey} disabled={!savedIt}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Revoke */}
      <AlertDialog open={revokeTarget !== null} onOpenChange={(o) => { if (!o && !revoking) setRevokeTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke "{revokeTarget?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>
              Any system using this key stops working with PharmaGuard NG at once. This cannot be undone; you can create a new key afterwards.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={revoking}>Keep the key</AlertDialogCancel>
            <AlertDialogAction className="bg-red-600 hover:bg-red-700" disabled={revoking} onClick={(e: MouseEvent) => { e.preventDefault(); void revoke(); /* stays open, showing "Revoking…", until done */ }}>
              {revoking ? "Revoking…" : "Revoke key"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
