import { createFileRoute } from "@tanstack/react-router";
import { Activity } from "lucide-react";
import { pageMeta } from "@/lib/meta";
import { useSession } from "@/lib/session";
import { useMyOrganizationId } from "@/lib/live/api";
import { AuditTrail } from "@/components/live/AuditTrail";

export const Route = createFileRoute("/_app/activity")({
  head: () => pageMeta("Activity — Spruceland IQ", "Server-recorded audit trail of every action."),
  component: ActivityPage,
});

/** The server-side audit trail. Previously this page combined a browser-local CRUD feed with
 *  browser-local ticket history — neither survived a refresh on another device, and neither was
 *  tamper-evident. It now reads the real audit_logs table: platform admins see every organization,
 *  everyone else sees the organization they administer. */
function ActivityPage() {
  const { session } = useSession();
  const { organizationId, loading } = useMyOrganizationId();
  const scope = session?.platformAdmin ? null : organizationId;

  return (
    <div className="space-y-3">
      <header>
        <h1 className="flex items-center gap-2 text-xl font-extrabold tracking-tight"><Activity className="h-6 w-6 text-primary" />Activity</h1>
        <p className="text-sm text-muted-foreground">
          {session?.platformAdmin ? "Every recorded action across all organizations." : "Recorded actions for your organization."}
        </p>
      </header>
      {loading && !session?.platformAdmin
        ? <p className="text-xs text-muted-foreground">Loading…</p>
        : <AuditTrail organizationId={scope} />}
    </div>
  );
}
