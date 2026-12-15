import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Plus, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePortalSession } from "@/components/portal/shared";
import { ClientReports, ClientReportsError, ReportRefreshError } from "@/components/portal/ClientReports";
import { clientReportsQuery } from "@/lib/client-report-query";
import { pageMeta } from "@/lib/meta";

export const Route = createFileRoute("/client_/app/tickets/")({
  head: () => pageMeta("Tickets — Spruceland Client Portal", "Authorized breakdown tickets with persisted repair status."),
  loader: ({ context }) => context.queryClient.ensureQueryData({ ...clientReportsQuery(context.clientSession), revalidateIfStale: true }),
  errorComponent: ClientReportsError,
  component: TicketsPage,
});

function TicketsPage() {
  const { session } = usePortalSession();
  const { data, refetch, isFetching, error } = useSuspenseQuery(clientReportsQuery(session));
  return <div className="space-y-4">
    <header className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-xl font-extrabold">Tickets</h1><div className="flex gap-2">
      <Button variant="outline" size="icon" aria-label="Refresh reports" disabled={isFetching} onClick={() => { void refetch(); }}><RefreshCw className="h-4 w-4" /></Button>
      <Button asChild size="sm"><Link to="/client/app/tickets/new"><Plus className="h-4 w-4" />New</Link></Button>
    </div></header>
    {error && <ReportRefreshError retry={() => { void refetch(); }} />}
    <ClientReports reports={data} />
  </div>;
}
