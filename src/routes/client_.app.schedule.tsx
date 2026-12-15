import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Wrench, ShieldCheck } from "lucide-react";
import { usePortalSession, fmtDate } from "@/components/portal/shared";
import { pageMeta } from "@/lib/meta";
import { useQuery } from "@tanstack/react-query";
import { clientAuth } from "@/lib/client-auth";
import { MaintenanceSchedule } from "@/components/live/MaintenanceSchedule";
import { LiveBlock, Pill } from "@/components/live/LiveBlock";
import { Button } from "@/components/ui/button";
import { calendarText, type CalendarRow, type CalendarRpc } from "@/lib/maintenance-calendar";

const clientCalendarRpc: CalendarRpc = async (name, args) => (clientAuth.rpc as any)(name, args);

export const Route = createFileRoute("/client_/app/schedule")({
  head: () => pageMeta("Schedule — Spruceland Client Portal", "Upcoming Spruceland service visits and Zambia Metrology Agency verification dates for your scales."),
  component: LiveClientSchedule,
});

function LiveClientSchedule() {
  const { session } = usePortalSession();
  const [tab, setTab] = useState<"service" | "zma">("service");
  const compliance = useQuery({
    queryKey: ["client-compliance", session.userId, session.clientId, session.locationId ?? "all"],
    enabled: tab === "zma",
    queryFn: async () => {
      const { data, error } = await clientCalendarRpc("list_equipment_compliance_status", { p_actor_organization_id: session.clientId, p_owner_organization_id: session.clientId, p_due_within_days: 60 });
      if (error) throw new Error(error.message);
      if (!Array.isArray(data)) throw new Error("Verification records could not be loaded.");
      return (data as CalendarRow[]).filter(row => !session.locationId || row["location_id"] === session.locationId);
    },
  });
  return <div className="space-y-3">
    <header><h1 className="text-xl font-extrabold">Schedule</h1><p className="text-xs text-muted-foreground">{session.clientName} · {session.site.name}</p></header>
    <div className="flex gap-2">
      <Button size="sm" variant={tab === "service" ? "default" : "outline"} onClick={() => setTab("service")}><Wrench className="h-4 w-4" />Service</Button>
      <Button size="sm" variant={tab === "zma" ? "default" : "outline"} onClick={() => setTab("zma")}><ShieldCheck className="h-4 w-4" />ZMA</Button>
    </div>
    {tab === "service" ? <MaintenanceSchedule rpc={clientCalendarRpc} actorId={session.clientId} ownerId={session.clientId} audience="client" userId={session.userId ?? ""} {...(session.locationId ? { locationId: session.locationId } : {})} />
      : <LiveBlock title="ZMA verification" loading={compliance.isPending} error={compliance.error instanceof Error ? compliance.error.message : null} empty={!compliance.data?.length} onReload={() => { void compliance.refetch(); }}>
        <ul className="divide-y">{compliance.data?.map(row => <li key={calendarText(row, "equipment_id")} className="flex flex-wrap items-start justify-between gap-2 py-3">
          <div className="min-w-0"><p className="break-words text-sm font-semibold">{calendarText(row, "equipment_name")}</p><p className="text-xs text-muted-foreground">S/N {calendarText(row, "serial_number")}</p><p className="text-xs">Valid until {fmtDate(calendarText(row, "valid_until"))}</p></div>
          <Pill tone={row["compliance_status"] === "compliant" ? "ok" : row["compliance_status"] === "expired" || row["compliance_status"] === "failed" ? "bad" : "warn"}>{calendarText(row, "compliance_status").replaceAll("_", " ")}</Pill>
        </li>)}</ul>
      </LiveBlock>}
  </div>;
}
