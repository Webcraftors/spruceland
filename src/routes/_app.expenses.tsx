import { pageMeta } from "@/lib/meta";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Receipt } from "lucide-react";
import { useLive, useMyOrganizationId } from "@/lib/live/api";
import { Expenses } from "@/components/finance/Expenses";
import { getPurchasingPermissions, type PurchasingPermission } from "@/lib/live/purchasing";

export const Route = createFileRoute("/_app/expenses")({
  head: () => pageMeta("Expenses — Spruceland IQ", "Claim fuel, travel and other costs you paid yourself, with a receipt photo."),
  component: ExpensesPage,
});

/** Every staff member's own expense claims (migration 0020). Approvers also get a link to the
 *  approval list under Financials. */
function ExpensesPage() {
  const { organizationId, loading } = useMyOrganizationId();
  const perms = useLive<PurchasingPermission[]>(async () => (organizationId ? getPurchasingPermissions(organizationId).catch(() => []) : []), [organizationId]);
  return (
    <div className="space-y-3">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-extrabold tracking-tight"><Receipt className="h-6 w-6 text-primary" />Expenses</h1>
          <p className="text-sm text-muted-foreground">Claim back fuel, travel and other work costs you paid yourself.</p>
        </div>
        {(perms.data ?? []).includes("finance.expenses.approve") && <Link to="/financials" search={{ tab: "expenses" }} className="text-xs text-primary hover:underline">Approve claims</Link>}
      </header>
      {loading ? <p className="text-sm text-muted-foreground">Loading…</p>
        : !organizationId ? <p className="text-sm text-muted-foreground">No organization found for this account.</p>
        : <Expenses organizationId={organizationId} scope="mine" />}
    </div>
  );
}
