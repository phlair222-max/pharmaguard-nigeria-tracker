// =====================================================================
// STEP 37d-2: the branch picker at the top of the screen.
// Shown only when the pharmacy has more than one open branch:
//   * the Owner chooses "All branches" (totals) or one branch;
//   * a Pharmacist or Cashier in several branches chooses one of them;
//   * staff in one branch see its name (nothing to choose).
// The choice is remembered on this device. Selling and changing stock always
// happen in one branch, so those screens ask for one when "All branches" is
// chosen. The database checks every branch choice again.
// =====================================================================
import { Building2 } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { store, useBranch, ALL_BRANCHES } from "@/lib/store";

export function BranchPicker() {
  const b = useBranch();
  if (!b.loaded || !b.multi) return null;
  if (b.mine.length === 0) {
    return (
      <span className="shrink-0 rounded-md border border-destructive/40 bg-destructive/10 px-2 py-1 text-xs text-destructive" title="Ask the Owner to add you to a branch">
        No branch
      </span>
    );
  }
  if (b.mine.length === 1 && !b.canPickAll) {
    return (
      <span className="flex max-w-[11rem] shrink-0 items-center gap-1.5 truncate rounded-md border px-2 py-1 text-xs text-muted-foreground" title="Your branch">
        <Building2 className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">{b.mine[0].name}</span>
      </span>
    );
  }
  return (
    <Select value={b.isAll ? ALL_BRANCHES : (b.current?.id ?? "")} onValueChange={(v) => store.setSelectedBranch(v)}>
      <SelectTrigger className="h-8 w-[9.5rem] shrink-0 gap-1 text-xs sm:w-[12rem]" aria-label="Branch" title="The branch you are working in">
        <Building2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <SelectValue placeholder="Choose a branch" />
      </SelectTrigger>
      <SelectContent>
        {b.canPickAll && <SelectItem value={ALL_BRANCHES}>All branches</SelectItem>}
        {b.mine.map((x) => (
          <SelectItem key={x.id} value={x.id}>{x.name}{x.isMain ? " (Main)" : ""}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
