import { useLive, type Row } from "@/lib/live/api";
import { LiveBlock, Pill } from "@/components/live/LiveBlock";
import { listEquipmentForOwner, listEquipmentComplianceForOwner, listMaintenanceScheduleForOwner } from "@/lib/live/org-admin";

const complianceTone = (s: string) => (s === "valid" || s === "compliant" ? "ok" : s === "expired" || s === "overdue" || s === "failed" ? "bad" : "warn");

/** Read-only equipment, compliance and maintenance-schedule summary for one client organization, as
 *  seen by STGL staff. Full equipment management (register, transfer, uploads) stays on the
 *  Equipment & ZMA page; this is the client-profile view of the same live data. */
export function ClientEquipment({ actorOrganizationId, clientOrganizationId }: { actorOrganizationId: string; clientOrganizationId: string }) {
  const { data: equipment, error: eqError, loading: eqLoading, reload: reloadEq } = useLive<Row[]>(() => listEquipmentForOwner(actorOrganizationId, clientOrganizationId), [actorOrganizationId, clientOrganizationId]);
  const { data: compliance, error: cError, loading: cLoading, reload: reloadC } = useLive<Row[]>(() => listEquipmentComplianceForOwner(actorOrganizationId, clientOrganizationId), [actorOrganizationId, clientOrganizationId]);
  const { data: schedule, error: sError, loading: sLoading, reload: reloadS } = useLive<Row[]>(() => listMaintenanceScheduleForOwner(actorOrganizationId, clientOrganizationId), [actorOrganizationId, clientOrganizationId]);

  return (
    <div className="space-y-3">
      <LiveBlock title="Registered equipment" hint="Scales and weighbridges this client owns." loading={eqLoading} error={eqError} empty={!equipment?.length} onReload={reloadEq}>
        <div className="grid gap-2 md:grid-cols-2">
          {equipment?.map((e) => (
            <div key={String(e["id"])} className="rounded-lg border border-border bg-background p-3">
              <p className="text-sm font-semibold">{e["equipment_name"] as string}{e["asset_tag"] ? <span className="text-muted-foreground font-normal"> · {e["asset_tag"] as string}</span> : ""}</p>
              <p className="text-[11px] text-muted-foreground">{e["manufacturer_name"] as string ?? "Unknown make"} {e["model_name"] as string ?? ""}</p>
              <Pill tone={e["lifecycle_status"] === "active" ? "ok" : "muted"}>{e["lifecycle_status"] as string}</Pill>
            </div>
          ))}
        </div>
      </LiveBlock>

      <LiveBlock title="Compliance status" hint="Service and ZMA verification due within 60 days or already due." loading={cLoading} error={cError} empty={!compliance?.length} onReload={reloadC}>
        <div className="space-y-2">
          {compliance?.map((c, i) => (
            <div key={String(c["equipment_id"] ?? i)} className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background p-2.5 text-xs">
              <span>{c["equipment_name"] as string ?? "Equipment"}</span>
              <Pill tone={complianceTone(String(c["status"] ?? c["due_status"] ?? ""))}>{String(c["status"] ?? c["due_status"] ?? "unknown").replaceAll("_", " ")}</Pill>
            </div>
          ))}
        </div>
      </LiveBlock>

      <LiveBlock title="Maintenance schedule" hint="Upcoming and recent scheduled service/ZMA occurrences." loading={sLoading} error={sError} empty={!schedule?.length} onReload={reloadS}>
        <div className="space-y-2">
          {schedule?.map((s, i) => (
            <div key={String(s["id"] ?? i)} className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background p-2.5 text-xs">
              <span>{s["equipment_name"] as string ?? "Equipment"} · {s["due_on"] ? new Date(String(s["due_on"])).toLocaleDateString() : "No date"}</span>
              <Pill tone={complianceTone(String(s["due_status"] ?? ""))}>{String(s["due_status"] ?? "scheduled").replaceAll("_", " ")}</Pill>
            </div>
          ))}
        </div>
      </LiveBlock>
    </div>
  );
}
