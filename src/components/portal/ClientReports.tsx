import { Link, useRouter } from "@tanstack/react-router";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fmtDate } from "@/components/portal/shared";
import type { LiveBreakdown } from "@/lib/client-breakdowns";

export function ClientReports({ reports }: { reports: LiveBreakdown[] }) {
  if (!reports.length) return <p className="py-6 text-sm text-muted-foreground">No breakdowns reported yet.</p>;
  return <ul className="divide-y divide-border">{reports.map(report => <li key={report.id}>
    <Link to="/client/app/tickets/$id" params={{ id: report.id }} className="block py-4 space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <span className="text-xs font-mono text-muted-foreground break-all">{report.reference ?? report.id.slice(0, 8)}</span>
        <span className="text-xs font-semibold text-primary capitalize">{report.status.replaceAll("_", " ")}</span>
      </div>
      <p className="text-sm font-semibold break-words">{report.fault_category ?? "Breakdown"}</p>
      <p className="text-xs text-muted-foreground line-clamp-2 break-words">{report.fault_description}</p>
      <p className="text-xs text-muted-foreground break-words">{[report.location_name, fmtDate(report.reported_at), report.latest_job?.technician_name].filter(Boolean).join(" · ")}</p>
    </Link>
  </li>)}</ul>;
}

export function ClientReportsError() {
  const router = useRouter();
  return <div className="space-y-4 py-6">
    <h1 className="text-xl font-bold">Reports unavailable</h1>
    <p role="alert" className="text-sm text-muted-foreground">We couldn’t load your reports. Please try again when the connection is available.</p>
    <Button onClick={() => { void router.invalidate(); }}><RefreshCw className="h-4 w-4" />Try again</Button>
  </div>;
}

export function ReportRefreshError({ retry }: { retry: () => void }) {
  return <div className="border border-destructive/30 rounded-md p-3 space-y-2">
    <p role="alert" className="text-sm text-destructive">Reports couldn’t be refreshed. The last loaded reports are shown below.</p>
    <Button size="sm" variant="outline" onClick={retry}><RefreshCw className="h-4 w-4" />Try again</Button>
  </div>;
}