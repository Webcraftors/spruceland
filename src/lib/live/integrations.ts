import { call, type Row } from "@/lib/live/api";
import type { SageSettings } from "@/lib/integrations/sage-za";

/** Wrappers for migration 0017 (Sage sync). */
export type Provider = "sage_business_cloud" | "sage_50_pastel";
export interface IntegrationConnection extends Row {
  id: string; provider: Provider; name: string; status: "active" | "paused" | "archived"; settings: SageSettings;
  has_agent_token: boolean; agent_token_hint: string | null; agent_last_seen_at: string | null;
  last_push_at: string | null; last_pull_at: string | null; last_auto_sync_at?: string | null; last_auto_sync_result?: { ok: boolean; sent?: number; failed?: number; error?: string; pulled?: Record<string, number> } | null; mapped: Record<string, number>; failures_7d: number; last_activity: string | null;
}
export interface SyncLogRow extends Row {
  id: string; direction: string; entity_type: string; local_id: string | null; external_id: string | null; ok: boolean; message: string | null;
  via: "app" | "agent" | "schedule"; actor_name: string | null; label: string | null; created_at: string;
}
export interface PendingRow extends Row { entity_type: string; local_id: string; payload: Row; last_error: string | null }

const org = (organizationId: string) => ({ p_organization_id: organizationId });

export const listConnections = (organizationId: string) => call<IntegrationConnection[]>("list_integration_connections", org(organizationId));
export const saveConnection = (organizationId: string, a: { id?: string | null; provider: Provider; name: string; settings: SageSettings; reason: string }) =>
  call<IntegrationConnection>("save_integration_connection", { ...org(organizationId), p_connection_id: a.id ?? null, p_provider: a.provider, p_name: a.name, p_settings: a.settings, p_reason: a.reason });
export const setConnectionStatus = (organizationId: string, id: string, status: "active" | "paused" | "archived", reason: string) =>
  call<IntegrationConnection>("set_integration_connection_status", { ...org(organizationId), p_connection_id: id, p_status: status, p_reason: reason });
export const issueAgentToken = (organizationId: string, id: string, reason: string) =>
  call<{ token: string; hint: string }>("issue_integration_agent_token", { ...org(organizationId), p_connection_id: id, p_reason: reason });
export const pendingSync = (organizationId: string, id: string, limit = 50) =>
  call<{ connection: IntegrationConnection; items: PendingRow[] }>("integration_pending", { ...org(organizationId), p_connection_id: id, p_limit: limit });
export const syncLog = (organizationId: string, id: string, onlyFailures = false) =>
  call<SyncLogRow[]>("list_integration_sync_log", { ...org(organizationId), p_connection_id: id, p_only_failures: onlyFailures, p_limit: 100 });
export const customerLinks = (organizationId: string, id: string) =>
  call<{ id: string; name: string; external_id: string | null }[]>("list_integration_customer_links", { ...org(organizationId), p_connection_id: id });
export const linkRecord = (organizationId: string, id: string, entity: "customer" | "item", localId: string, externalId: string, reason: string) =>
  call("integration_map_external_id", { ...org(organizationId), p_connection_id: id, p_entity_type: entity, p_local_id: localId, p_external_id: externalId, p_reason: reason });
export const exportRows = (organizationId: string, entity: "customers" | "invoices" | "credit_notes" | "receipts", from: string | null, to: string | null) =>
  call<Row[]>("integration_export_rows", { ...org(organizationId), p_entity: entity, p_from: from, p_to: to });

/** Runs a Sage Business Cloud operation on the server as the signed-in user. */
export async function runSage<T = Row>(op: "test" | "push" | "pull" | "customers" | "purchases_push" | "purchases_pull", organizationId: string, connectionId: string): Promise<T> {
  const { supabase } = await import("@/integrations/supabase/client");
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error("Please sign in again.");
  const res = await fetch("/api/public/sage", { method: "POST", headers: { Authorization: `Bearer ${data.session.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify({ op, organizationId, connectionId }) });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error ?? "Sage sync failed.");
  return body;
}
