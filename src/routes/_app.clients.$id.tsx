import { pageMeta } from "@/lib/meta";
import { createFileRoute, Link, useParams } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowLeft, Building2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { readPortalAccess, type PortalOrganization } from "@/lib/portal-access";
import { useMyOrganizationId } from "@/lib/live/api";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { OrgLocations } from "@/components/live/OrgLocations";
import { ClientEquipment } from "@/components/live/ClientEquipment";
import { ClientActivity } from "@/components/live/ClientActivity";
import { EquipmentChangeRequests } from "@/components/live/EquipmentChangeRequests";
import { OrgDepartments } from "@/components/live/OrgDepartments";
import { AuditTrail } from "@/components/live/AuditTrail";
import { ClientCommercial } from "@/components/finance/ClientCommercial";
import { ClientPortalSetup } from "@/components/live/ClientPortalSetup";
import { EntityEmails } from "@/components/mail/EntityEmails";

export const Route = createFileRoute("/_app/clients/$id")({
  head: () => pageMeta("Client — Spruceland IQ", "Client organization profile, equipment, compliance and service activity."),
  component: ClientDetail,
});

function ClientDetail() {
  const { id } = useParams({ from: "/_app/clients/$id" });
  const { organizationId: actorOrganizationId, loading: actorLoading } = useMyOrganizationId();
  const [client, setClient] = useState<PortalOrganization | null | undefined>(undefined);

  useEffect(() => {
    readPortalAccess(supabase, false)
      .then((access) => setClient(access?.organizations.find((o) => o.id === id) ?? null))
      .catch(() => setClient(null));
  }, [id]);

  return (
    <div className="space-y-3">
      <Link to="/clients" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft className="h-3.5 w-3.5" />All clients</Link>
      <header>
        <h1 className="flex items-center gap-2 text-xl font-extrabold tracking-tight"><Building2 className="h-6 w-6 text-primary" />{client === undefined ? "Loading…" : client?.name ?? "Client"}</h1>
        {client && <p className="text-xs text-muted-foreground">/{client.slug} · {client.locations?.length ?? 0} site{client.locations?.length === 1 ? "" : "s"}</p>}
      </header>

      {!actorLoading && actorOrganizationId && client && (
        <Tabs defaultValue="equipment">
          <TabsList className="flex-wrap">
            <TabsTrigger value="equipment">Equipment & compliance</TabsTrigger>
            <TabsTrigger value="activity">Breakdowns & jobs</TabsTrigger>
            <TabsTrigger value="requests">Change requests</TabsTrigger>
            <TabsTrigger value="sites">Sites</TabsTrigger>
            <TabsTrigger value="departments">Departments</TabsTrigger>
            <TabsTrigger value="audit">Audit</TabsTrigger>
            <TabsTrigger value="commercial">Commercial</TabsTrigger>
            <TabsTrigger value="emails">Emails</TabsTrigger>
            <TabsTrigger value="portal">Portal</TabsTrigger>
          </TabsList>
          <TabsContent value="equipment" className="mt-3"><ClientEquipment actorOrganizationId={actorOrganizationId} clientOrganizationId={id} /></TabsContent>
          <TabsContent value="activity" className="mt-3"><ClientActivity clientOrganizationId={id} /></TabsContent>
          <TabsContent value="requests" className="mt-3"><EquipmentChangeRequests actorOrganizationId={actorOrganizationId} ownerOrganizationId={id} /></TabsContent>
          <TabsContent value="sites" className="mt-3"><OrgLocations organizationId={id} /></TabsContent>
          <TabsContent value="departments" className="mt-3"><OrgDepartments organizationId={id} /></TabsContent>
          <TabsContent value="audit" className="mt-3"><AuditTrail organizationId={id} title="Client audit trail" /></TabsContent>
          <TabsContent value="commercial" className="mt-3"><ClientCommercial issuerOrganizationId={actorOrganizationId} clientOrganizationId={id} /></TabsContent>
          <TabsContent value="emails" className="mt-3"><EntityEmails entityType="client" entityId={id} title="Emails with this client" /></TabsContent>
          <TabsContent value="portal" className="mt-3"><ClientPortalSetup organizationId={id} slug={client?.slug ?? null} name={client?.name ?? "this client"} /></TabsContent>
        </Tabs>
      )}
    </div>
  );
}
