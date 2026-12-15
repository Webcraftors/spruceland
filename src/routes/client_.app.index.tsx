import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Plus, CalendarClock, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePortalSession } from "@/components/portal/shared";
import { ClientReports, ClientReportsError, ReportRefreshError } from "@/components/portal/ClientReports";
import { clientReportsQuery } from "@/lib/client-report-query";
import { pageMeta } from "@/lib/meta";

export const Route = createFileRoute("/client_/app/")({
  head: () => pageMeta("Home — Spruceland Client Portal", "Authorized breakdown reports and access to your equipment service schedule."),
  loader: ({ context }) => context.queryClient.ensureQueryData({ ...clientReportsQuery(context.clientSession), revalidateIfStale: true }),
  errorComponent: ClientReportsError,
  component: ClientHome,
});

function ClientHome() {
  const { session } = usePortalSession();
  const { data: reports, error, refetch } = useSuspenseQuery(clientReportsQuery(session));
  return <div className="space-y-6">
    <header className="space-y-2 border-b border-border pb-5">
      <p className="text-xs font-semibold text-primary">{session.portalBranding?.portalName ?? session.clientName}</p>
      <h1 className="text-xl font-extrabold break-words">Welcome, {session.employeeName}</h1>
      <p className="text-xs text-muted-foreground break-words">{session.site.name} · {session.department}</p>
      <Button asChild className="mt-3"><Link to="/client/app/tickets/new"><Plus className="h-4 w-4" />Report a breakdown</Link></Button>
    </header>
    <Link to="/client/app/schedule" className="flex items-center gap-3 border-b border-border pb-5">
      <CalendarClock className="h-5 w-5 text-primary shrink-0" />
      <div className="flex-1 min-w-0"><h2 className="text-sm font-bold">Service & ZMA schedule</h2><p className="text-xs text-muted-foreground">Equipment maintenance and verification dates</p></div>
      <ChevronRight className="h-4 w-4 shrink-0" />
    </Link>
    {error && <ReportRefreshError retry={() => { void refetch(); }} />}
    <section><div className="flex items-center justify-between gap-3"><h2 className="text-sm font-bold">Recent reports</h2><Link to="/client/app/tickets" className="text-xs font-semibold text-primary">View all</Link></div><ClientReports reports={reports.slice(0, 5)} /></section>
  </div>;
}
