import { pageMeta } from "@/lib/meta";
import { createFileRoute } from "@tanstack/react-router";
import { format } from "date-fns";
import { useSession } from "@/lib/session";
import { LiveDashboard } from "@/components/live/LiveDashboard";

export const Route = createFileRoute("/_app/dashboard")({
  head: () => pageMeta("Live operations dashboard — Spruceland IQ", "Authorized jobs, breakdowns, overdue work and technician workload."),
  component: Dashboard,
});

function Dashboard() {
  const { session } = useSession();
  if (!session) return null;
  return <div className="space-y-4">
    <header><p className="text-[11px] text-muted-foreground">{format(new Date(), "EEEE, d MMM yyyy")}</p><h1 className="text-xl md:text-2xl font-extrabold tracking-tight">Welcome back, {session.name.split(" ")[0]}.</h1><p className="text-sm text-muted-foreground">Your live operations at a glance.</p></header>
    <LiveDashboard />
  </div>;
}
