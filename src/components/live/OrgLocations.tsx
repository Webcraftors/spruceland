import { useState } from "react";
import { toast } from "sonner";
import { useLive, type Row } from "@/lib/live/api";
import { LiveBlock, Pill } from "@/components/live/LiveBlock";
import { Button } from "@/components/ui/button";
import { FormDialog, type Field } from "@/components/live/FormDialog";
import { Plus } from "lucide-react";
import {
  getManagedLocations, createLocation, setLocationStatus, getOrganizationLocationTypes,
  type ManagedLocation,
} from "@/lib/live/org-admin";

/** Sites/branches for an organization, backed by get_managed_locations / create_location /
 *  set_location_status. Editing an existing location's details (update_location) is left to a
 *  follow-up pass — this covers registering new sites and retiring old ones, which is the
 *  immediate need for Client 360 branches and Super Admin org setup. */
export function OrgLocations({ organizationId }: { organizationId: string }) {
  const { data: locations, error, loading, reload } = useLive<ManagedLocation[]>(() => getManagedLocations(organizationId, true), [organizationId]);
  const { data: types } = useLive<Row[]>(() => getOrganizationLocationTypes(organizationId), [organizationId]);
  const [creating, setCreating] = useState(false);
  const rows = locations ?? [];

  const fields: Field[] = [
    { name: "name", label: "Site name", required: true },
    { name: "location_type", label: "Type", type: "select", required: true, options: (types ?? []).map((t) => ({ value: String(t["type_code"]), label: String(t["display_name"]) })) },
    { name: "location_code", label: "Site code" },
    { name: "city", label: "City" },
    { name: "province", label: "Province" },
    { name: "country", label: "Country" },
  ];

  const toggleStatus = (loc: ManagedLocation) => {
    const next = loc.status === "active" ? "inactive" : "active";
    const reason = window.prompt(`Reason for setting ${loc.name} to ${next}?`)?.trim();
    if (!reason) return;
    setLocationStatus({ organizationId, locationId: loc.id, status: next, reason })
      .then(() => { toast.success(`${loc.name} is now ${next}.`); reload(); })
      .catch((e) => toast.error(e instanceof Error ? e.message : "That didn't save."));
  };

  return (
    <>
      <LiveBlock title="Sites" hint="Branches/locations for this organization." loading={loading} error={error} empty={!rows.length} onReload={reload}
        actions={<Button size="sm" onClick={() => setCreating(true)}><Plus className="mr-1 h-3.5 w-3.5" />New site</Button>}>
        <div className="space-y-2">
          {rows.map((loc) => (
            <div key={loc.id} className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background p-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold">{loc.name} {loc.location_code && <span className="text-muted-foreground font-normal">· {loc.location_code}</span>}</p>
                <p className="text-[11px] text-muted-foreground capitalize">{loc.location_type.replaceAll("_", " ")}{loc.city ? ` · ${loc.city}` : ""}{loc.province ? `, ${loc.province}` : ""}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Pill tone={loc.status === "active" ? "ok" : "bad"}>{loc.status}</Pill>
                <Button size="sm" variant="outline" onClick={() => toggleStatus(loc)}>{loc.status === "active" ? "Retire" : "Reactivate"}</Button>
              </div>
            </div>
          ))}
        </div>
      </LiveBlock>

      <FormDialog
        open={creating}
        title="New site"
        fields={fields}
        onClose={() => setCreating(false)}
        onSubmit={async (v) => {
          await createLocation({ organizationId, name: v.name, locationType: v.location_type, locationCode: v.location_code || undefined, city: v.city || undefined, province: v.province || undefined, country: v.country || undefined });
          toast.success("Site created.");
          reload();
        }}
      />
    </>
  );
}
