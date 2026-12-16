import { toast } from "sonner";
import { useLive } from "@/lib/live/api";
import { LiveBlock, Pill } from "@/components/live/LiveBlock";
import { Switch } from "@/components/ui/switch";
import { getManagedOrganizationApplications, setOrganizationApplicationStatus, type OrgApplication } from "@/lib/live/org-admin";

/** Which applications (portals/APK flavors) are enabled for an organization, backed by
 *  get_managed_organization_applications / set_organization_application_status. */
export function OrgApplications({ organizationId }: { organizationId: string }) {
  const { data: apps, error, loading, reload } = useLive<OrgApplication[]>(() => getManagedOrganizationApplications(organizationId), [organizationId]);
  const rows = apps ?? [];

  const toggle = (a: OrgApplication) => {
    setOrganizationApplicationStatus({ organizationId, applicationId: a.application_id, enabled: !a.is_enabled, expectedEnabled: a.is_enabled, reason: `Toggled from Organizations` })
      .then(() => { toast.success(`${a.application_name} ${!a.is_enabled ? "enabled" : "disabled"}.`); reload(); })
      .catch((e) => toast.error(e instanceof Error ? e.message : "That didn't save."));
  };

  return (
    <LiveBlock title="Applications" hint="Portals and app flavors available to this organization." loading={loading} error={error} empty={!rows.length} onReload={reload}>
      <div className="space-y-2">
        {rows.map((a) => (
          <div key={a.application_id} className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background p-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold">{a.application_name} {a.is_protected && <Pill tone="warn">protected</Pill>}</p>
              <p className="text-[11px] text-muted-foreground">{a.application_type} · {a.assigned_members} assigned{a.is_registered ? "" : " · not yet registered"}</p>
            </div>
            <Switch checked={a.is_enabled} disabled={a.is_protected} onCheckedChange={() => toggle(a)} />
          </div>
        ))}
      </div>
    </LiveBlock>
  );
}
