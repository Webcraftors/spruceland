import { pageMeta } from "@/lib/meta";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Building2, Plus, ShieldAlert } from "lucide-react";
import { useSession } from "@/lib/session";
import { supabase } from "@/integrations/supabase/client";
import { readPortalAccess, type PortalOrganization } from "@/lib/portal-access";
import { createClientOrganization } from "@/lib/live/org-admin";
import { Button } from "@/components/ui/button";
import { FormDialog } from "@/components/live/FormDialog";
import { Pill } from "@/components/live/LiveBlock";

export const Route = createFileRoute("/_app/organizations/")({
  head: () => pageMeta("Organizations — Spruceland IQ", "Platform-wide organization management for Super Admin."),
  component: OrganizationsPage,
});

function OrganizationsPage() {
  const { session } = useSession();
  const [orgs, setOrgs] = useState<PortalOrganization[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const load = () => {
    readPortalAccess(supabase, false)
      .then((access) => setOrgs(access?.organizations ?? []))
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load organizations."));
  };
  useEffect(load, []);

  if (!session?.platformAdmin) {
    return (
      <div className="grid place-items-center p-10 text-center">
        <ShieldAlert className="mb-2 h-8 w-8 text-destructive" />
        <p className="text-sm font-semibold">Super Admin access required</p>
        <p className="text-xs text-muted-foreground">Your account isn't a platform administrator.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-extrabold tracking-tight"><Building2 className="h-6 w-6 text-primary" />Organizations</h1>
          <p className="text-sm text-muted-foreground">Every organization on the platform — STGL and every client.</p>
        </div>
        <Button size="sm" onClick={() => setCreating(true)}><Plus className="mr-1 h-3.5 w-3.5" />New client organization</Button>
      </header>

      {error && <p className="text-xs text-destructive">{error}</p>}
      {!error && orgs === null && <p className="text-xs text-muted-foreground">Loading…</p>}
      {orgs && orgs.length === 0 && <p className="text-xs text-muted-foreground">No organizations visible to this account.</p>}

      <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
        {orgs?.map((o) => (
          <Link key={o.id} to="/organizations/$id" params={{ id: o.id }} className="rounded-lg border border-border bg-card p-3 hover:border-primary/50">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-semibold">{o.name}</p>
              {o.slug === "stgl" && <Pill tone="primary">STGL</Pill>}
            </div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">/{o.slug} · {o.locations?.length ?? 0} site{o.locations?.length === 1 ? "" : "s"}</p>
            <div className="mt-1.5 flex flex-wrap gap-1">{o.applications?.map((a) => <Pill key={a.id}>{a.name}</Pill>)}</div>
          </Link>
        ))}
      </div>

      <FormDialog
        open={creating}
        title="New client organization"
        fields={[
          { name: "name", label: "Organization name", required: true },
          { name: "slug", label: "Portal address slug (e.g. acme)", required: true },
        ]}
        onClose={() => setCreating(false)}
        onSubmit={async (v) => {
          await createClientOrganization({ name: v.name, slug: v.slug.trim().toLowerCase() });
          toast.success(`${v.name} created.`);
          load();
        }}
      />
    </div>
  );
}
