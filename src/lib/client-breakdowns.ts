import { clientAuth } from "@/lib/client-auth";

/** Real breakdown reports for signed-in client accounts (permission-checked database functions). */
export type LiveBreakdown = { id: string; reference?: string; status: string; fault_description: string; fault_category?: string | null; location_name?: string | null; reported_at: string; latest_job?: { reference?: string; technician_name?: string | null; status?: string } | null };

const PRIORITY: Record<string, string> = { low: "low", medium: "normal", normal: "normal", high: "high", urgent: "critical", critical: "critical" };
export const toDbPriority = (p: string) => PRIORITY[p.toLowerCase()] ?? "normal";

export async function reportLiveBreakdown(input: { organizationId: string; locationId?: string; description: string; fault: string; priority: string; contactName: string; equipmentId?: string; requestKey?: string }) {
  const { data, error } = await (clientAuth.rpc as any)("report_breakdown", {
    p_organization_id: input.organizationId, p_location_id: input.locationId ?? null, p_equipment_id: input.equipmentId ?? null,
    p_fault_description: input.description, p_fault_category: input.fault, p_priority: toDbPriority(input.priority),
    p_contact_name: input.contactName, p_contact_phone: null, p_contact_email: null,
    p_client_request_key: input.requestKey ?? crypto.randomUUID(), p_channel: "client_portal",
  });
  if (error) throw new Error(/denied|42501/i.test(error.message) ? "Your account isn't allowed to report breakdowns for this store." : error.message);
  return data;
}

export async function listLiveBreakdowns(organizationId: string): Promise<LiveBreakdown[]> {
  const { data, error } = await (clientAuth.rpc as any)("list_breakdowns", { p_organization_id: organizationId, p_status: null, p_limit: 100, p_offset: 0 });
  if (error) throw new Error(error.message);
  return (data ?? []) as LiveBreakdown[];
}

export type LiveScale = { id: string; make: string; model: string; serial: string; type: string; capacity: string; department: string };
/** Scales registered at the client's store, for the breakdown form. */
export async function listLiveScales(organizationId: string, locationId?: string): Promise<LiveScale[]> {
  const { data, error } = await (clientAuth.rpc as any)("list_equipment", { p_actor_organization_id: organizationId, p_owner_organization_id: organizationId, p_location_id: locationId ?? null, p_lifecycle_status: "active", p_limit: 500, p_offset: 0 });
  if (error) throw new Error(error.message);
  return ((data ?? []) as any[]).map(e => ({ id: e.id, make: e.manufacturer_name ?? e.equipment_name ?? "Scale", model: e.model_name ?? "", serial: e.serial_number ?? e.asset_tag ?? "—", type: e.equipment_name ?? "Scale", capacity: e.asset_tag ?? "", department: "" }));
}
