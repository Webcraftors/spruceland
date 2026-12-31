import { pushBatch, pullReceipts, pushPurchasingBatch, pullPurchasing, sageFetcher, sageEnv, type SyncStore, type PurchasingStore } from "@/server/sage.server";
import type { PurchasingItem } from "@/lib/integrations/sage-purchasing";
import { sageFailureText, type PendingItem, type SageSettings } from "@/lib/integrations/sage-za";
import { dbFailure, PublicError, type DbError } from "@/server/http.server";

/**
 * Scheduled Sage Business Cloud sync (POST /api/public/cron/sage-sync, cron secret). Runs every
 * connection whose "Automatic sync" setting is due (migration 0019), with the same push/pull rules as
 * the manual buttons, which stay available. Uses the service-role cron_* functions; activity is logged
 * with via = 'schedule'. A failing connection is recorded and the others still run.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- functions added in 0019; types regenerate after it is applied
type Rpc = (fn: string, args: Record<string, unknown>) => Promise<{ data: any; error: DbError | null }>;
interface DueConnection { id: string; organization_id: string; settings: SageSettings; last_pull_at: string | null }

const MAX_BATCHES = 4; // up to 4 × 50 records per connection per run

export async function runScheduledSageSync(rpcOverride?: Rpc, fetchImpl: typeof fetch = fetch) {
  let rpc = rpcOverride;
  if (!rpc) {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    rpc = supabaseAdmin.rpc.bind(supabaseAdmin) as unknown as Rpc;
  }
  const must = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await rpc!(fn, args);
    if (error) throw dbFailure(error, "The sync could not be saved.");
    return data;
  };
  const due = (await must("cron_due_integration_connections", {})) as DueConnection[];
  const env = sageEnv();
  const summary: { id: string; ok: boolean; sent?: number; failed?: number; pulled?: Record<string, number>; error?: string }[] = [];
  for (const conn of due) {
    try {
      if (!env.apiKey || !env.user || !env.password) throw new PublicError("Sage isn't set up on the server (SAGE_ZA_API_KEY, SAGE_ZA_USERNAME, SAGE_ZA_PASSWORD).");
      const sage = sageFetcher(conn.settings, env, fetchImpl);
      const store: SyncStore = {
        pending: async (limit) => (await must("cron_integration_pending", { p_connection_id: conn.id, p_limit: limit })) as PendingItem[],
        record: (item, ok, externalId, message) => must("cron_integration_record_result", { p_connection_id: conn.id, p_entity_type: item.entity_type, p_local_id: item.local_id, p_ok: ok, p_external_id: externalId ?? null, p_message: message }),
        receipt: async (r, currency) => ((await must("cron_integration_pulled_receipt", { p_connection_id: conn.id, p_external_id: r.externalId, p_customer_external_id: r.customerExternalId,
          p_payment_date: r.date, p_amount: r.amount, p_currency: currency, p_reference: r.reference })) as { status: string }).status,
      };
      let sent = 0, failed = 0;
      for (let i = 0; i < MAX_BATCHES; i++) {
        const batch = await pushBatch(store, sage, conn.settings, 50);
        sent += batch.results.filter((r) => r.ok).length;
        failed += batch.results.filter((r) => !r.ok).length;
        // Stop when nothing is left, or when a batch made no progress (everything failing the same way).
        if (!batch.more || batch.results.every((r) => !r.ok)) break;
      }
      const pulled = conn.settings.sync?.payments_in === "pull" ? await pullReceipts(store, sage, conn) : undefined;
      // Money out (0020): send waiting suppliers / supplier payments, then refresh the Sage landing area.
      const pstore: PurchasingStore = {
        pending: async (limit) => (await must("cron_purchasing_pending", { p_connection_id: conn.id, p_limit: limit })) as PurchasingItem[],
        record: (item, ok, externalId, message) => must("cron_purchasing_result", { p_connection_id: conn.id, p_entity_type: item.entity_type, p_local_id: item.local_id, p_ok: ok, p_external_id: externalId ?? null, p_message: message }),
        land: async (entity, rows) => (await must("cron_store_sage_records", { p_connection_id: conn.id, p_entity_type: entity, p_rows: rows })) as { seen: number; new: number },
      };
      for (let i = 0; i < MAX_BATCHES; i++) {
        const batch = await pushPurchasingBatch(pstore, sage, conn.settings, 50);
        sent += batch.results.filter((r) => r.ok).length;
        failed += batch.results.filter((r) => !r.ok).length;
        if (!batch.more || batch.results.every((r) => !r.ok)) break;
      }
      const purchasing = conn.settings.purchasing?.pull === "off" ? undefined : await pullPurchasing(pstore, sage);
      await must("cron_integration_finish", { p_connection_id: conn.id, p_ok: true, p_summary: { sent, failed, ...(pulled ? { pulled } : {}), ...(purchasing ? { purchasing } : {}) } });
      summary.push({ id: conn.id, ok: true, sent, failed, pulled });
    } catch (e) {
      const error = e instanceof PublicError ? e.message : sageFailureText(e);
      await rpc("cron_integration_finish", { p_connection_id: conn.id, p_ok: false, p_summary: { error } });
      summary.push({ id: conn.id, ok: false, error });
    }
  }
  return { connections: summary.length, summary };
}
