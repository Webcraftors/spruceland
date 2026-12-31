import { pageMeta } from "@/lib/meta";
import { createFileRoute, Link, useParams } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Building2, ShieldAlert } from "lucide-react";
import { useSession } from "@/lib/session";
import { supabase } from "@/integrations/supabase/client";
import { readPortalAccess, type PortalOrganization } from "@/lib/portal-access";
import { updateOrganization, setOrganizationStatus } from "@/lib/live/org-admin";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FinanceSettings } from "@/components/finance/FinanceSettings";
import { TeamMembers } from "@/components/live/TeamMembers";
import { RolesPermissions } from "@/components/live/RolesPermissions";
import { OrgLocations } from "@/components/live/OrgLocations";
import { OrgApplications } from "@/components/live/OrgApplications";
import { OrgConfiguration } from "@/components/live/OrgConfiguration";
import { OrgDepartments } from "@/components/live/OrgDepartments";
import { EquipmentConfiguration } from "@/components/live/EquipmentConfiguration";
import { AuditTrail } from "@/components/live/AuditTrail";
import { useAssistantRecord } from "@/lib/assistant/page-record";

export const Route = createFileRoute("/_app/organizations/$id")({
  head: () => pageMeta("Organization — Spruceland IQ", "Manage one organization's members, roles, sites and configuration."),
  component: OrganizationDetail,
});

function OrganizationDetail() {
  const { id } = useParams({ from: "/_app/organizations/$id" });
  const { session } = useSession();
  const [org, setOrg] = useState<PortalOrganization | null | undefined>(undefined);
  useAssistantRecord(org ? { type: "organization", id, label: org.name } : null);

  const load = () => {
    readPortalAccess(supabase, false)
      .then((access) => setOrg(access?.organizations.find((o) => o.id === id) ?? null))
      .catch(() => setOrg(null));
  };
  useEffect(load, [id]);

  if (!session?.platformAdmin) {
    return (
      <div className="grid place-items-center p-10 text-center">
        <ShieldAlert className="mb-2 h-8 w-8 text-destructive" />
        <p className="text-sm font-semibold">Super Admin access required</p>
      </div>
    );
  }

  const rename = () => {
    const name = window.prompt("New organization name?", org?.name ?? "")?.trim();
    if (!name) return;
    updateOrganization({ organizationId: id, name }).then(() => { toast.success("Organization renamed."); load(); }).catch((e) => toast.error(e instanceof Error ? e.message : "That didn't save."));
  };

  const setStatus = (status: "active" | "suspended") => {
    const reason = window.prompt(`Reason for setting this organization to ${status}?`)?.trim();
    if (!reason) return;
    setOrganizationStatus({ organizationId: id, status, reason }).then(() => toast.success(`Organization set to ${status}.`)).catch((e) => toast.error(e instanceof Error ? e.message : "That didn't save."));
  };

  return (
    <div className="space-y-3">
      <Link to="/organizations" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft className="h-3.5 w-3.5" />All organizations</Link>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="flex items-center gap-2 text-xl font-extrabold tracking-tight"><Building2 className="h-6 w-6 text-primary" />{org === undefined ? "Loading…" : org?.name ?? "Organization"}</h1>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={rename}>Rename</Button>
          <Button size="sm" variant="outline" onClick={() => setStatus("active")}>Set active</Button>
          <Button size="sm" variant="outline" className="text-destructive" onClick={() => setStatus("suspended")}>Suspend</Button>
        </div>
      </header>
      {org && <p className="text-xs text-muted-foreground">/{org.slug}</p>}

      <Tabs defaultValue="members">
        <TabsList className="flex-wrap">
          <TabsTrigger value="members">Members</TabsTrigger>
          <TabsTrigger value="roles">Roles</TabsTrigger>
          <TabsTrigger value="departments">Departments</TabsTrigger>
          <TabsTrigger value="sites">Sites</TabsTrigger>
          <TabsTrigger value="applications">Applications</TabsTrigger>
          <TabsTrigger value="equipment">Equipment data</TabsTrigger>
          <TabsTrigger value="configuration">Configuration</TabsTrigger>
          <TabsTrigger value="finance">Finance settings</TabsTrigger>
          <TabsTrigger value="audit">Audit</TabsTrigger>
        </TabsList>
        <TabsContent value="members" className="mt-3"><TeamMembers organizationId={id} /></TabsContent>
        <TabsContent value="roles" className="mt-3"><RolesPermissions organizationId={id} /></TabsContent>
        <TabsContent value="departments" className="mt-3"><OrgDepartments organizationId={id} /></TabsContent>
        <TabsContent value="sites" className="mt-3"><OrgLocations organizationId={id} /></TabsContent>
        <TabsContent value="applications" className="mt-3"><OrgApplications organizationId={id} /></TabsContent>
        <TabsContent value="equipment" className="mt-3"><EquipmentConfiguration organizationId={id} /></TabsContent>
        <TabsContent value="configuration" className="mt-3"><OrgConfiguration organizationId={id} /></TabsContent>
        <TabsContent value="finance" className="mt-3"><FinanceSettings organizationId={id} /></TabsContent>
        <TabsContent value="audit" className="mt-3"><AuditTrail organizationId={id} title="Organization audit trail" /></TabsContent>
      </Tabs>
    </div>
  );
}
