import { pageMeta } from "@/lib/meta";
import { createFileRoute } from "@tanstack/react-router";
import { Card, CardContent } from "@/components/ui/card";
import { DollarSign } from "lucide-react";

export const Route = createFileRoute("/_app/financials")({
  head: () => pageMeta("Financials — Spruceland IQ", "Revenue, profit and expense reporting."),
  component: FinancialsPage,
});

/** No financial backend exists yet, and the owner hasn't confirmed how revenue, tax, depreciation
 *  or mileage reimbursement should be calculated (see docs/mvp-build-plan-2026-12-15.md, Epic 5).
 *  Previously this page showed charts built from invented numbers (src/data/financials.ts)
 *  presented as if they were real — that's worse than showing nothing, so it's an honest
 *  placeholder until those definitions exist and a real backend can compute them. */
function FinancialsPage() {
  return (
    <div className="space-y-3">
      <header>
        <h1 className="flex items-center gap-2 text-xl font-extrabold tracking-tight"><DollarSign className="h-6 w-6 text-primary" />Financials</h1>
        <p className="text-sm text-muted-foreground">Revenue, profit, recurring income and branch expenses.</p>
      </header>
      <Card className="border-dashed">
        <CardContent className="p-6 text-center space-y-2">
          <p className="text-sm font-semibold">Coming soon</p>
          <p className="mx-auto max-w-md text-xs text-muted-foreground">
            This page needs confirmed definitions before it can show real figures: recognized vs. collected
            revenue, recurring contract revenue, tax treatment, depreciation, expense categories and mileage
            reimbursement per office. Once those are agreed and a backend computes them from real job and
            order records, this page will replace this placeholder.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
