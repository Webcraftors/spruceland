import { pageMeta } from "@/lib/meta";
import { createFileRoute } from "@tanstack/react-router";
import { Shield } from "lucide-react";
import { useMyOrganizationId } from "@/lib/live/api";
import { RolesPermissions } from "@/components/live/RolesPermissions";

export const Route = createFileRoute("/_app/permissions")({
  head: () => pageMeta("Permissions — Spruceland IQ", "STGL roles and their permissions."),
  component: PermissionsPage,
});

function PermissionsPage() {
  const { organizationId, loading } = useMyOrganizationId();
  return (
    <div className="space-y-3">
      <header>
        <h1 className="text-xl font-extrabold tracking-tight flex items-center gap-2"><Shield className="h-6 w-6 text-primary" />Permissions</h1>
        <p className="text-sm text-muted-foreground">Organization roles and their permission sets, enforced server-side on every call.</p>
      </header>
      {organizationId ? <RolesPermissions organizationId={organizationId} /> : loading ? <p className="text-xs text-muted-foreground">Loading…</p> : <p className="text-xs text-destructive">Could not resolve your organization.</p>}
    </div>
  );
}
