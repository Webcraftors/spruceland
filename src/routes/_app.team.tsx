import { pageMeta } from "@/lib/meta";
import { createFileRoute } from "@tanstack/react-router";
import { useMyOrganizationId } from "@/lib/live/api";
import { TeamMembers } from "@/components/live/TeamMembers";

export const Route = createFileRoute("/_app/team")({
  head: () => pageMeta("Team — Spruceland IQ", "Authorized STGL team members, roles and status."),
  component: TeamPage,
});

function TeamPage() {
  const { organizationId, loading } = useMyOrganizationId();
  return (
    <div className="space-y-3">
      <header>
        <h1 className="text-xl font-extrabold tracking-tight">Team</h1>
        <p className="text-sm text-muted-foreground">Authorized STGL members, their roles and status.</p>
      </header>
      {organizationId ? <TeamMembers organizationId={organizationId} /> : loading ? <p className="text-xs text-muted-foreground">Loading…</p> : <p className="text-xs text-destructive">Could not resolve your organization.</p>}
    </div>
  );
}
