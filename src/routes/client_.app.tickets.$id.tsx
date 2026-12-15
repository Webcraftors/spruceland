import { createFileRoute, Link } from "@tanstack/react-router";
import { usePortalSession } from "@/components/portal/shared";
import { pageMeta } from "@/lib/meta";
import { clientAuth } from "@/lib/client-auth";
import { LiveBreakdownDetail } from "@/components/live/RepairRecord";

export const Route = createFileRoute("/client_/app/tickets/$id")({
  head: ({ params }) => pageMeta(`Ticket ${params.id} — Spruceland Client Portal`, "Authorized breakdown details, technician repair record and client approval."),
  component: TicketDetail,
});

function TicketDetail() {
  const { id } = Route.useParams();
  const { session } = usePortalSession();
  return <div className="space-y-4"><Link to="/client/app/tickets" className="text-sm text-primary">Back to tickets</Link><LiveBreakdownDetail client={clientAuth} id={id} employee={{ name: session.employeeName, employeeRef: session.employeeRef }} /></div>;
}
