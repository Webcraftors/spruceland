import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Briefcase } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { LiveBreakdownDetail } from "@/components/live/RepairRecord";
import { pageMeta } from "@/lib/meta";
import { EntityEmails } from "@/components/mail/EntityEmails";

export const Route = createFileRoute("/_app/client-tickets/$id")({
  head: ({ params }) => pageMeta(`Breakdown ${params.id} — Spruceland IQ`, "Authorized breakdown details, attachments and signed repair records."),
  component: AdminTicket,
});

function AdminTicket() {
  const { id } = Route.useParams();
  return <div className="space-y-4 max-w-4xl">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Link to="/client-tickets" className="inline-flex items-center gap-1 text-sm text-muted-foreground"><ArrowLeft className="h-4 w-4" />Client breakdowns</Link>
      <Button asChild variant="outline" size="sm"><Link to="/jobs"><Briefcase className="mr-2 h-4 w-4" />Open jobs board</Link></Button>
    </div>
    <LiveBreakdownDetail client={supabase} id={id} />
    <EntityEmails entityType="breakdown" entityId={id} title="Emails about this breakdown" />
  </div>;
}
