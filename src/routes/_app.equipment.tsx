import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { call, myOrganizationId, useLive, type Row } from "@/lib/live/api";
import { LiveBlock, Pill } from "@/components/live/LiveBlock";
import { FormDialog } from "@/components/live/FormDialog";
import { MaintenanceSchedule } from "@/components/live/MaintenanceSchedule";
import { EquipmentFiles } from "@/components/live/EquipmentFiles";
import { supabase } from "@/integrations/supabase/client";
import { occurrenceIdOf, type CalendarRpc, type OccurrenceJob } from "@/lib/maintenance-calendar";
import { transferDestinations, transferProblem, type TransferLocation } from "@/lib/equipment-transfer";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useAssistantRecord } from "@/lib/assistant/page-record";

const staffCalendarRpc: CalendarRpc = async (name, args) => (supabase.rpc as any)(name, args);

export const Route = createFileRoute("/_app/equipment")({
  head: () => ({ meta: [
    { title: "Equipment & ZMA — Spruceland IQ" },
    { name: "description", content: "Scale register, service schedule and ZMA verification status." },
    { property: "og:title", content: "Equipment & ZMA — Spruceland IQ" },
    { property: "og:description", content: "Scale register, service schedule and ZMA verification status." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
  ] }),
  component: EquipmentPage,
});

const tone = (s: string) => (s === "valid" || s === "compliant" ? "ok" : s === "expired" || s === "overdue" || s === "failed" ? "bad" : "warn");

function EquipmentPage() {
  const [q, setQ] = useState("");
  const [ownerId, setOwnerId] = useState("");
  const scope = useLive<{ actorId: string; userId: string; owners: { id: string; name: string }[] }>(async org => {
    if (!org) throw new Error("Your account isn't linked to a company yet.");
    const access = await call<Row>("get_portal_access");
    const owners: { id: string; name: string }[] = (access["organizations"] ?? []).map((o: Row) => ({ id: String(o["id"]), name: String(o["name"]) }));
    try {
      const relationships = await call<Row[]>("get_equipment_service_relationships", { p_organization_id: org });
      for (const relationship of relationships ?? []) {
        const id = String(relationship["owner_organization_id"]);
        if (!owners.some(owner => owner.id === id)) owners.push({ id, name: String(relationship["relationship_name"] ?? "Service client") });
      }
    } catch (error) {
      // Lack of relationship-view permission must not grant additional company discovery.
      if (!(error instanceof Error) || !/permission|denied/i.test(error.message)) throw error;
    }
    return { actorId: org, userId: String(access["user_id"]), owners };
  });
  const selectedOwner = ownerId || scope.data?.owners.find(owner => owner.id !== scope.data?.actorId)?.id || scope.data?.owners[0]?.id || "";
  const eq = useLive<{ list: Row[]; compliance: Row[]; locations: TransferLocation[] }>(async (org) => {
    if (!org || !selectedOwner) return { list: [], compliance: [], locations: [] };
    const [list, compliance] = await Promise.all([
      call<Row[]>("list_equipment", { p_actor_organization_id: org, p_owner_organization_id: selectedOwner, p_limit: 500, p_offset: 0 }),
      call<Row[]>("list_equipment_compliance_status", { p_actor_organization_id: org, p_owner_organization_id: selectedOwner, p_due_within_days: 60 }),
    ]);
    // Sites are only listed for people allowed to manage that company's locations; without that, moving is simply not offered.
    let locations: TransferLocation[] = [];
    try { locations = ((await call<Row[]>("get_managed_locations", { p_organization_id: selectedOwner })) ?? []).map(l => ({ id: String(l["id"]), name: String(l["name"]), status: String(l["status"]), city: l["city"] ?? null })); }
    catch (error) { if (!(error instanceof Error) || !/permission|denied/i.test(error.message)) throw error; }
    return { list: list ?? [], compliance: compliance ?? [], locations };
  }, [selectedOwner]);
  const [verifying, setVerifying] = useState<Row | null>(null);
  const [files, setFiles] = useState<Row | null>(null);
  const [servicing, setServicing] = useState<Row | null>(null);
  // Service jobs already raised from calendar occurrences (list_jobs is staff-only; others simply see no links).
  const serviceJobs = useLive<Map<string, OccurrenceJob>>(async () => {
    const out = new Map<string, OccurrenceJob>();
    if (!selectedOwner) return out;
    try {
      const jobs = await call<Row[]>("list_jobs", { p_view: "all", p_organization_id: selectedOwner, p_limit: 500, p_offset: 0 });
      for (const j of jobs ?? []) if (j["maintenance_occurrence_id"] && j["status"] !== "cancelled") out.set(String(j["maintenance_occurrence_id"]), { id: String(j["id"]), reference: String(j["reference"]), status: String(j["status"]), technician_name: (j["technician_name"] as string) ?? null });
    } catch (error) { if (!(error instanceof Error) || !/permission|denied/i.test(error.message)) throw error; }
    return out;
  }, [selectedOwner]);
  const [moving, setMoving] = useState<Row | null>(null);
  const shown = verifying ?? files ?? servicing ?? moving;
  useAssistantRecord(shown ? { type: "equipment", id: shown["equipment_id"] ?? shown["id"], label: `${shown["equipment_name"] ?? ""} S/N ${shown["serial_number"] ?? "unknown"}` } : null);
  const sites = eq.loading ? [] : eq.data?.locations ?? [];
  const siteName = (id: unknown) => sites.find(l => l.id === id)?.name;
  const destinations = transferDestinations(sites, moving?.["location_id"]);
  const comp = new Map((eq.loading ? [] : eq.data?.compliance ?? []).map((c) => [c["equipment_id"], c]));
  const list = (eq.loading ? [] : eq.data?.list ?? []).filter((e) => `${e["equipment_name"]} ${e["serial_number"]} ${e["asset_tag"] ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  const count = (s: string) => (eq.loading ? [] : eq.data?.compliance ?? []).filter((c) => c["compliance_status"] === s).length;

  return (
    <div className="space-y-3">
      <header>
        <h1 className="text-xl md:text-2xl font-extrabold tracking-tight">Equipment & ZMA</h1>
        <p className="text-[11px] text-muted-foreground">Every scale you service, its next service and its ZMA verification.</p>
      </header>
      {scope.error && <p role="alert" className="text-xs text-destructive">{scope.error}</p>}
      <DropdownMenu><DropdownMenuTrigger asChild><Button variant="outline" disabled={scope.loading} className="max-w-full whitespace-normal text-left">{scope.data?.owners.find(owner => owner.id === selectedOwner)?.name ?? "Choose company"}</Button></DropdownMenuTrigger>
        <DropdownMenuContent>{scope.data?.owners.map(owner => <DropdownMenuItem key={owner.id} onClick={() => { setOwnerId(owner.id); setVerifying(null); }}>{owner.name}</DropdownMenuItem>)}</DropdownMenuContent>
      </DropdownMenu>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[["Scales", eq.loading ? 0 : eq.data?.list.length ?? 0], ["ZMA valid", count("compliant")], ["Due in 60 days", count("due_soon")], ["Expired / none", count("expired") + count("never_verified")]].map(([l, v]) => (
          <div key={l} className="rounded-xl border bg-card p-2.5"><p className="text-[10px] text-muted-foreground">{l}</p><p className="text-lg font-extrabold text-primary">{v}</p></div>
        ))}
      </div>
      <LiveBlock title="Scale register" loading={eq.loading} error={eq.error} empty={!eq.data?.list.length} onReload={eq.reload}
        actions={<Input className="h-8 w-40 text-xs" placeholder="Search serial or name" value={q} onChange={(e) => setQ(e.target.value)} />}>
        <ul className="divide-y">
          {list.map((e) => { const c = comp.get(e["id"]); return (
            <li key={e["id"]} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <p className="text-xs font-bold">{e["equipment_name"]} <span className="font-normal text-muted-foreground">S/N {e["serial_number"]}</span> <Pill>{e["lifecycle_status"]}</Pill></p>
                {siteName(e["location_id"]) && <p className="text-[11px] text-muted-foreground">Site: {siteName(e["location_id"])}</p>}
                <p className="text-[11px] text-muted-foreground">ZMA: {c ? <><Pill tone={tone(c["compliance_status"]) as any}>{String(c["compliance_status"]).replace("_", " ")}</Pill> {c["valid_until"] && `until ${c["valid_until"]}`}</> : "no record"}</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {transferDestinations(sites, e["location_id"]).length > 0 && <Button size="sm" variant="ghost" className="h-7 text-[11px]" onClick={() => setMoving(e)}>Move site</Button>}
                <Button size="sm" variant="ghost" className="h-7 text-[11px]" onClick={() => setFiles(e)}>Photos & documents</Button>
                <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => setVerifying(e)}>Record ZMA verification</Button>
              </div>
            </li>); })}
        </ul>
      </LiveBlock>
      {scope.data && selectedOwner && <MaintenanceSchedule rpc={staffCalendarRpc} actorId={scope.data.actorId} ownerId={selectedOwner} audience="staff" userId={scope.data.userId}
        jobs={serviceJobs.data ?? undefined} onCreateJob={serviceJobs.error ? undefined : setServicing} />}
      {files && scope.data && <EquipmentFiles actorOrganizationId={scope.data.actorId} equipment={files} onClose={() => setFiles(null)} />}
      <FormDialog open={!!servicing} title={`Service job · ${String(servicing?.["equipment_name"] ?? "equipment")}`} onClose={() => setServicing(null)}
        fields={[{ name: "description", label: "What to do", required: true, initial: [servicing?.["plan_name"], servicing?.["maintenance_type_name"]].filter(Boolean).join(" · ") || "Scheduled maintenance" },
          { name: "date", label: "Scheduled for", type: "date", initial: String(servicing?.["due_on"] ?? "").slice(0, 10) },
          { name: "priority", label: "Priority", type: "select", initial: "normal", options: ["low", "normal", "high", "urgent"].map(p => ({ value: p, label: p })) }]}
        onSubmit={async (v) => {
          try {
            if (!servicing) throw new Error("Choose a calendar entry first.");
            const job = await call<Row>("create_job", { p_organization_id: selectedOwner, p_description: (v["description"] ?? "").trim(), p_job_type: "maintenance",
              p_equipment_id: servicing["equipment_id"], p_location_id: servicing["location_id"] ?? null, p_scheduled_for: v["date"] || null,
              p_priority: v["priority"] || "normal", p_maintenance_occurrence_id: occurrenceIdOf(servicing) });
            toast.success(`Job ${job["reference"] ?? ""} created. Assign a technician from Jobs; they complete it with a signed job card.`); void serviceJobs.reload();
          } catch (e) { toast.error((e as Error).message); throw e; }
        }} />
      <FormDialog open={!!moving} title={`Move ${moving?.["equipment_name"] ?? "equipment"} · S/N ${moving?.["serial_number"] ?? "—"}`} onClose={() => setMoving(null)}
        fields={[{ name: "to", label: `Move to (now at ${siteName(moving?.["location_id"]) ?? "no site"})`, type: "select", required: true, options: destinations.map(l => ({ value: l.id, label: l.city ? `${l.name} · ${l.city}` : l.name })) },
          { name: "reason", label: "Reason for the move", required: true }]}
        onSubmit={async (v) => {
          try {
            if (!moving) throw new Error("Select equipment before moving it.");
            const problem = transferProblem({ destinationId: v["to"] ?? "", reason: v["reason"] ?? "", currentLocationId: moving["location_id"], locations: sites });
            if (problem) throw new Error(problem);
            const org = await myOrganizationId();
            if (!org) throw new Error("Please sign in again.");
            await call("transfer_equipment", { p_actor_organization_id: org, p_equipment_id: moving["id"], p_destination_location_id: v["to"], p_expected_record_version: moving["record_version"], p_reason: (v["reason"] ?? "").trim() });
            toast.success("Equipment moved"); void eq.reload();
          } catch (e) { toast.error((e as Error).message); throw e; }
        }} />
      <FormDialog open={!!verifying} title={`ZMA verification · ${verifying?.["serial_number"] ?? ""}`} onClose={() => setVerifying(null)}
        fields={[{ name: "on", label: "Verified on", type: "date", required: true }, { name: "until", label: "Valid until", type: "date", required: true },
          { name: "outcome", label: "Outcome", type: "select", required: true, options: [{ value: "passed", label: "Passed" }, { value: "conditional", label: "Conditional" }, { value: "failed", label: "Failed" }] },
          { name: "cert", label: "Certificate number" }, { name: "seal", label: "Seal number" }, { name: "notes", label: "Notes" }]}
        onSubmit={async (v) => {
          try {
            if (!verifying) throw new Error("Select equipment before recording verification.");
            const org = await myOrganizationId();
            if (!org) throw new Error("Please sign in again.");
            await call("record_equipment_verification", { p_actor_organization_id: org, p_equipment_id: verifying["id"], p_verified_on: v["on"], p_valid_until: v["until"],
              p_outcome: v["outcome"], p_certificate_number: v["cert"] || null, p_seal_number: v["seal"] || null, p_notes: v["notes"] || null, p_authority: "ZMA" });
            toast.success("Verification recorded"); void eq.reload();
          } catch (e) { toast.error((e as Error).message); throw e; }
        }} />
    </div>
  );
}
