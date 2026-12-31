import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { validateReportMedia } from "./report-media";
export type RepairClient = SupabaseClient<Database>;
export type Approval = { full_name: string; employee_ref: string; approved_at: string; /** Spruceland only. */ approved_by_account?: string | null };
export type RepairCard = {
  id: string; reference: string; revision: number; job_id: string; snapshot: Record<string, Record<string, string> | null>;
  fault_identified: string; work_carried_out: string; repair_outcome: string; recommendations: string | null;
  signature_method: string; signature_data?: string | null; client_representative_name: string | null; physical_card_reference: string | null;
  service_date: string; created_at: string; is_superseded: boolean; client_approval: Approval | null;
};
export type BreakdownRecord = {
  id: string; reference: string; status: string; fault_description: string; fault_category: string | null;
  reported_at: string; contact_name: string | null; location_name: string | null; equipment_name: string | null;
  latest_job: { id: string; reference: string; technician_name: string | null; status: string } | null; job_cards: RepairCard[];
};
export async function readBreakdown(client: RepairClient, id: string): Promise<BreakdownRecord> {
  const { data, error } = await client.rpc("get_breakdown_record", { p_id: id });
  if (error) throw new Error(error.message);
  return data as unknown as BreakdownRecord;
}
export async function readRepairCard(client: RepairClient, id: string): Promise<RepairCard> {
  const { data, error } = await client.rpc("get_repair_card", { p_id: id });
  if (error) throw new Error(error.message);
  return data as unknown as RepairCard;
}
export async function uploadReportMedia(client: RepairClient, breakdownId: string, attachmentId: string, file: File) {
  const invalid = validateReportMedia(file);
  if (invalid) throw new Error(invalid);
  const path = `${breakdownId}/${attachmentId}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-100)}`;
  const { error } = await client.storage.from("breakdown-media").upload(path, file, { contentType: file.type, upsert: false });
  if (error && !/already exists|duplicate/i.test(error.message)) throw new Error(`Could not upload ${file.name}. Retry to attach it to the saved report.`);
}
export async function listReportMedia(client: RepairClient, id: string) {
  const bucket = client.storage.from("breakdown-media");
  const { data, error } = await bucket.list(id, { limit: 100 });
  if (error) throw new Error("Could not load report attachments.");
  return Promise.all((data ?? []).filter(f => f.id).map(async f => {
    const { data: signed, error: signedError } = await bucket.createSignedUrl(`${id}/${f.name}`, 600);
    if (signedError) throw new Error("Could not open a report attachment.");
    return { name: f.name.slice(37), url: signed.signedUrl, video: String(f.metadata?.["mimetype"] ?? "").startsWith("video/") };
  }));
}