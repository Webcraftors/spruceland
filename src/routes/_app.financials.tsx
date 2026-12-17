import { pageMeta } from "@/lib/meta";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { DollarSign } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLive, useMyOrganizationId } from "@/lib/live/api";
import { isMissingFunction } from "@/lib/live/org-admin";
import { getMyFinancePermissions, has, type FinancePermission } from "@/lib/live/finance";
import { FinanceSettings, SetupNotice } from "@/components/finance/FinanceSettings";
import { SalesDocuments } from "@/components/finance/SalesDocuments";
import { FinanceOverview } from "@/components/finance/FinanceOverview";
import { Payments } from "@/components/finance/Payments";
import { BillableJobs } from "@/components/finance/BillableJobs";
import { FinanceReports } from "@/components/finance/FinanceReports";
import { SageIntegration } from "@/components/finance/SageIntegration";
import { Purchases } from "@/components/finance/Purchases";
import { Expenses } from "@/components/finance/Expenses";
import { getPurchasingPermissions, type PurchasingPermission } from "@/lib/live/purchasing";

const TABS = ["overview", "quotes", "invoices", "credit-notes", "payments", "billing", "purchases", "expenses", "reports", "sage", "settings"] as const;
type Tab = (typeof TABS)[number];

export const Route = createFileRoute("/_app/financials")({
  head: () => pageMeta("Financials — Spruceland IQ", "Quotations, invoices, credit notes, payments and revenue."),
  validateSearch: (s: Record<string, unknown>): { tab?: Tab } => ({ tab: TABS.includes(s["tab"] as Tab) ? (s["tab"] as Tab) : undefined }),
  component: FinancialsPage,
});

/** Financials. What each person sees follows their finance permissions (migration 0013): company
 *  revenue figures (sales, collections, VAT summary) need finance.revenue.view and are left out of the
 *  database's answer otherwise; Admins without it still prepare and issue documents, record payments
 *  and chase debtors. Every number on these screens comes from the database. */
function FinancialsPage() {
  const { organizationId, loading } = useMyOrganizationId();
  const navigate = useNavigate();
  const { tab } = Route.useSearch();
  const perms = useLive<FinancePermission[]>(async () => (organizationId ? getMyFinancePermissions(organizationId) : []), [organizationId]);
  // Money-out keys come from migration 0020; until it is applied this quietly returns nothing.
  const pperms = useLive<PurchasingPermission[]>(async () => (organizationId ? getPurchasingPermissions(organizationId).catch(() => []) : []), [organizationId]);

  if (loading || (perms.loading && !perms.data)) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (!organizationId) return <p className="text-sm text-muted-foreground">No organization found for this account.</p>;
  if (perms.error && isMissingFunction(perms.error)) return <Shell><SetupNotice migration="0013_finance_foundation.sql" /></Shell>;
  if (perms.error) return <Shell><p className="text-sm text-destructive">{perms.error}</p></Shell>;
  const p = perms.data ?? [];
  const pp = pperms.data ?? [];
  const canPurchases = pp.includes("finance.purchases.manage"), canApprove = pp.includes("finance.expenses.approve");
  if (!p.length && !canPurchases && !canApprove) return <Shell><p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">You don't have access to financials. Ask an Owner to give your role a finance permission.</p></Shell>;

  const canDocs = has(p, "finance.documents.view");
  const visible: Tab[] = [
    ...(canDocs ? (["overview", "quotes", "invoices", "credit-notes", "payments"] as Tab[]) : []),
    ...(has(p, "jobs.completed.view") ? (["billing"] as Tab[]) : []),
    ...(canPurchases ? (["purchases"] as Tab[]) : []),
    ...(canApprove ? (["expenses"] as Tab[]) : []),
    ...(canDocs ? (["reports"] as Tab[]) : []),
    ...(has(p, "finance.settings.manage") || has(p, "finance.documents.issue") ? (["sage"] as Tab[]) : []),
    ...(has(p, "finance.settings.manage") || canDocs ? (["settings"] as Tab[]) : []),
  ];
  const active = tab && visible.includes(tab) ? tab : visible[0] ?? "settings";
  const label: Record<Tab, string> = { overview: "Overview", quotes: "Quotations", invoices: "Invoices", "credit-notes": "Credit notes", payments: "Payments", billing: "Ready to bill", purchases: "Purchases", expenses: "Expense claims", reports: "Reports", sage: "Sage", settings: "Settings" };

  return (
    <Shell>
      <Tabs value={active} onValueChange={(v) => void navigate({ to: "/financials", search: { tab: v as Tab } })}>
        <TabsList className="flex-wrap">{visible.map((t) => <TabsTrigger key={t} value={t}>{label[t]}</TabsTrigger>)}</TabsList>
        <TabsContent value="overview" className="mt-3"><FinanceOverview organizationId={organizationId} /></TabsContent>
        <TabsContent value="quotes" className="mt-3"><SalesDocuments organizationId={organizationId} kind="quote" permissions={p} /></TabsContent>
        <TabsContent value="invoices" className="mt-3"><SalesDocuments organizationId={organizationId} kind="invoice" permissions={p} /></TabsContent>
        <TabsContent value="credit-notes" className="mt-3"><SalesDocuments organizationId={organizationId} kind="credit_note" permissions={p} /></TabsContent>
        <TabsContent value="payments" className="mt-3"><Payments organizationId={organizationId} permissions={p} /></TabsContent>
        <TabsContent value="billing" className="mt-3"><BillableJobs organizationId={organizationId} permissions={p} /></TabsContent>
        <TabsContent value="purchases" className="mt-3"><Purchases organizationId={organizationId} /></TabsContent>
        <TabsContent value="expenses" className="mt-3"><Expenses organizationId={organizationId} scope="all" /></TabsContent>
        <TabsContent value="reports" className="mt-3"><FinanceReports organizationId={organizationId} permissions={p} /></TabsContent>
        <TabsContent value="sage" className="mt-3"><SageIntegration organizationId={organizationId} permissions={p} /></TabsContent>
        <TabsContent value="settings" className="mt-3"><FinanceSettings organizationId={organizationId} /></TabsContent>
      </Tabs>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="space-y-3">
      <header>
        <h1 className="flex items-center gap-2 text-xl font-extrabold tracking-tight"><DollarSign className="h-6 w-6 text-primary" />Financials</h1>
        <p className="text-sm text-muted-foreground">Quotations, invoices, credit notes, payments and revenue.</p>
      </header>
      {children}
    </div>
  );
}
