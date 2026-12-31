import { z } from "zod/v4";
import { userClientFromRequest, NO_STORE } from "@/server/user-client.server";
import { checkPersonLimit, dbFailure, PublicError, type DbError } from "@/server/http.server";
import {
  sageRequestFor, sageIdFrom, sageErrorMessage, sageResults, receiptFrom, sageUrl, basicAuth, SageReplyError, sageFailureText,
  type SageSettings, type PendingItem, type SageCall, type PulledReceipt,
} from "@/lib/integrations/sage-za";
import { sagePurchasingRequest, supplierFromSage, supplierInvoiceFromSage, type PurchasingItem, type LandedRow } from "@/lib/integrations/sage-purchasing";

/**
 * POST /api/public/sage — Sage Business Cloud Accounting sync, run by a signed-in finance user.
 * Every database step runs AS THAT USER (migration 0017 checks finance.settings.manage /
 * finance.documents.issue / finance.payments.record). Sage credentials are server secrets:
 * SAGE_ZA_API_KEY, SAGE_ZA_USERNAME, SAGE_ZA_PASSWORD. Nothing is deleted in Sage.
 *   op "test"      — sign in to Sage and check the company id
 *   op "push"      — send pending customers, invoices, credit notes and receipts (one batch)
 *   op "pull"      — bring in receipts captured in Sage (once each, unallocated)
 *   op "customers" — list Sage customers so a client can be linked by hand (read-only)
 *   op "purchases_push" — send waiting suppliers (and supplier payments, when switched on) (0020)
 *   op "purchases_pull" — read Sage suppliers and supplier invoices into the landing area (0020)
 */
const Input = z.object({
  op: z.enum(["test", "push", "pull", "customers", "purchases_push", "purchases_pull"]),
  organizationId: z.guid(),
  connectionId: z.guid(),
  limit: z.number().int().min(1).max(100).optional(),
});

const MAX_PAGES = 10; // Sage allows 5,000 calls a day per user; one run stays far below that.
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });

interface Connection { id: string; provider: string; status: string; settings: SageSettings; last_pull_at: string | null }
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- functions added in 0017; types regenerate after it is applied
type Rpc = (fn: string, args: Record<string, unknown>) => Promise<{ data: any; error: DbError | null }>;

export type SageFetch = (call: SageCall) => Promise<unknown>;

/** Where push/pull read and record. The signed-in route uses the user's own permission-checked
 *  functions; the scheduled run (sage-cron.server.ts) uses the service-role cron_* functions. */
export interface SyncStore {
  pending: (limit: number) => Promise<PendingItem[]>;
  record: (item: PendingItem, ok: boolean, externalId: string | undefined, message: string) => Promise<unknown>;
  receipt: (r: PulledReceipt, currency: string | null) => Promise<string>;
}
export interface PushResult { results: { entity_type: string; local_id: string; ok: boolean; external_id?: string; message: string }[]; more: boolean }

/** Sends one batch of waiting records to Sage, in the database's dependency order. */
export async function pushBatch(store: SyncStore, sage: SageFetch, settings: SageSettings, limit: number): Promise<PushResult> {
  const results: PushResult["results"] = [];
  for (const item of await store.pending(limit)) {
    let externalId: string | undefined, message: string, ok = false;
    try {
      externalId = sageIdFrom(await sage(sageRequestFor(item, settings)));
      ok = true; message = "Created in Sage";
    } catch (e) {
      message = sageFailureText(e);
    }
    await store.record(item, ok, externalId, message);
    results.push({ entity_type: item.entity_type, local_id: item.local_id, ok, external_id: externalId, message });
  }
  return { results, more: (await store.pending(1)).length > 0 };
}

export type PullCounts = Record<"created" | "duplicate" | "unmapped_customer" | "before_start_date" | "skipped", number>;

/** Brings receipts captured in Sage in, newest first, stopping a week before the last pull. */
export async function pullReceipts(store: SyncStore, sage: SageFetch, conn: { settings: SageSettings; last_pull_at: string | null }): Promise<PullCounts> {
  const since = conn.last_pull_at ? new Date(new Date(conn.last_pull_at).getTime() - 7 * 86400000).toISOString().slice(0, 10) : conn.settings.start_date ?? null;
  const counts: PullCounts = { created: 0, duplicate: 0, unmapped_customer: 0, before_start_date: 0, skipped: 0 };
  let reachedOld = false;
  for (let page = 0; page < MAX_PAGES && !reachedOld; page++) {
    // Newest first so a run reaches recent receipts; the $orderby/$skip parameters are unconfirmed
    // against STGL's company — if Sage rejects them the run fails loudly and nothing is written.
    const rows = sageResults(await sage({ method: "GET", path: "CustomerReceipt/Get", query: { includeCustomerDetails: "false", $orderby: "Date desc", $skip: String(page * 100) } }));
    for (const r of rows) {
      const receipt = receiptFrom(r);
      if (!receipt) { counts.skipped++; continue; }
      if (since && receipt.date < since) { reachedOld = true; continue; }
      const status = (await store.receipt(receipt, conn.settings.sage_currency ?? null)) as keyof PullCounts;
      counts[status] = (counts[status] ?? 0) + 1;
    }
    if (rows.length < 100) break;
  }
  return counts;
}

/** Money out (migration 0020): where purchasing push/pull read and record. */
export interface PurchasingStore {
  pending: (limit: number) => Promise<PurchasingItem[]>;
  record: (item: PurchasingItem, ok: boolean, externalId: string | undefined, message: string) => Promise<unknown>;
  land: (entity: "supplier" | "supplier_invoice", rows: LandedRow[]) => Promise<{ seen: number; new: number }>;
}

export async function pushPurchasingBatch(store: PurchasingStore, sage: SageFetch, settings: SageSettings, limit: number): Promise<PushResult> {
  const results: PushResult["results"] = [];
  for (const item of await store.pending(limit)) {
    let externalId: string | undefined, message: string, ok = false;
    try {
      externalId = sageIdFrom(await sage(sagePurchasingRequest(item, settings)));
      ok = true; message = "Created in Sage";
    } catch (e) {
      message = sageFailureText(e);
    }
    await store.record(item, ok, externalId, message);
    results.push({ entity_type: item.entity_type, local_id: item.local_id, ok, external_id: externalId, message });
  }
  return { results, more: (await store.pending(1)).length > 0 };
}

/** Reads every Sage supplier and supplier invoice (up to MAX_PAGES pages each) into the landing area. */
export async function pullPurchasing(store: PurchasingStore, sage: SageFetch) {
  const out: Record<"supplier" | "supplier_invoice", { seen: number; new: number; skipped: number }> = {
    supplier: { seen: 0, new: 0, skipped: 0 }, supplier_invoice: { seen: 0, new: 0, skipped: 0 },
  };
  const sources = [["supplier", "Supplier/Get", supplierFromSage], ["supplier_invoice", "SupplierInvoice/Get", supplierInvoiceFromSage]] as const;
  for (const [entity, path, map] of sources) {
    for (let page = 0; page < MAX_PAGES; page++) {
      // Same $skip paging as Customer/Get (unconfirmed against STGL's company; a rejection fails loudly).
      const rows = sageResults(await sage({ method: "GET", path, query: { $skip: String(page * 100) } }));
      const landed = rows.map((r) => map(r)).filter((r): r is LandedRow => r !== null);
      out[entity].skipped += rows.length - landed.length;
      if (landed.length) {
        const r = await store.land(entity, landed);
        out[entity].seen += r.seen; out[entity].new += r.new;
      }
      if (rows.length < 100) break;
    }
  }
  return out;
}

export function sageEnv() {
  return { apiKey: process.env["SAGE_ZA_API_KEY"] ?? "", user: process.env["SAGE_ZA_USERNAME"] ?? "", password: process.env["SAGE_ZA_PASSWORD"] ?? "" };
}

export function sageFetcher(settings: SageSettings, env: { apiKey: string; user: string; password: string }, fetchImpl: typeof fetch = fetch): SageFetch {
  return async (call) => {
    const res = await fetchImpl(sageUrl(settings, env.apiKey, call), {
      method: call.method,
      headers: { Authorization: basicAuth(env.user, env.password), Accept: "application/json", ...(call.body ? { "Content-Type": "application/json" } : {}) },
      body: call.body ? JSON.stringify(call.body) : undefined,
    });
    const text = await res.text();
    let body: unknown = text;
    try { body = text ? JSON.parse(text) : null; } catch { /* keep text */ }
    if (!res.ok) throw new SageReplyError(sageErrorMessage(res.status, body));
    return body;
  };
}

export async function handleSage(request: Request, fetchImpl: typeof fetch = fetch) {
  const auth = await userClientFromRequest(request, 4000);
  if (auth instanceof Response) return auth;
  let input: z.infer<typeof Input>;
  try { input = Input.parse(JSON.parse(auth.body)); } catch { return json({ error: "Bad request" }, 400); }
  const rpc: Rpc = async (fn, args) => {
    const r = await (auth.client.rpc as unknown as Rpc)(fn, args);
    return r;
  };
  const must = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await rpc(fn, args);
    if (error) throw dbFailure(error, "The sync could not be saved. Try again.");
    return data;
  };

  const limited = await checkPersonLimit(rpc, "sage_sync");
  if (limited) return limited;

  try {
    const list = (await must("list_integration_connections", { p_organization_id: input.organizationId })) as Connection[];
    const conn = list.find((c) => c.id === input.connectionId);
    if (!conn) return json({ error: "Connection not found" }, 404);
    if (conn.provider !== "sage_business_cloud") return json({ error: "Sage 50 / Pastel syncs through the agent on the Sage computer, not from here." }, 400);
    if (input.op !== "test" && conn.status !== "active") return json({ error: "Turn the connection on before syncing." }, 400);

    const env = sageEnv();
    if (!env.apiKey || !env.user || !env.password) {
      return json({ error: "Sage isn't set up on the server yet: it needs SAGE_ZA_API_KEY, SAGE_ZA_USERNAME and SAGE_ZA_PASSWORD.", setup: true }, 503);
    }
    const sage = sageFetcher(conn.settings, env, fetchImpl);
    const base = { p_organization_id: input.organizationId, p_connection_id: conn.id };

    if (input.op === "test") {
      try {
        const companies = sageResults(await sage({ method: "GET", path: "Company/Get" }));
        const match = companies.find((c) => String(c["ID"]) === String(conn.settings.company_id));
        const ok = Boolean(match);
        const message = ok ? `Signed in to Sage. Company: ${String(match?.["Name"] ?? conn.settings.company_id)}` : `Signed in, but company ${conn.settings.company_id ?? "(not set)"} is not one this Sage user can open.`;
        await must("integration_log_test", { ...base, p_ok: ok, p_message: message, p_details: { companies: companies.length } });
        return json({ ok, message, companies: companies.map((c) => ({ id: String(c["ID"]), name: String(c["Name"] ?? "") })) });
      } catch (e) {
        if (e instanceof PublicError) throw e;
        const message = sageFailureText(e);
        await must("integration_log_test", { ...base, p_ok: false, p_message: message, p_details: {} });
        return json({ ok: false, message });
      }
    }

    if (input.op === "customers") {
      const out: { id: string; name: string; email: string | null }[] = [];
      for (let page = 0; page < MAX_PAGES; page++) {
        // Paging with $skip is Sage's documented list behaviour (100 per page); unconfirmed against STGL's company.
        const rows = sageResults(await sage({ method: "GET", path: "Customer/Get", query: { $skip: String(page * 100) } }));
        out.push(...rows.map((r) => ({ id: String(r["ID"]), name: String(r["Name"] ?? ""), email: (r["Email"] as string) ?? null })));
        if (rows.length < 100) break;
      }
      return json({ customers: out });
    }

    if (input.op === "purchases_push" || input.op === "purchases_pull") {
      const pstore: PurchasingStore = {
        pending: async (limit) => (await must("integration_purchasing_pending", { ...base, p_limit: limit })) as PurchasingItem[],
        record: (item, ok, externalId, message) => must("integration_purchasing_result", { ...base, p_entity_type: item.entity_type, p_local_id: item.local_id, p_ok: ok, p_external_id: externalId ?? null, p_message: message }),
        land: async (entity, rows) => (await must("integration_store_sage_records", { ...base, p_entity_type: entity, p_rows: rows })) as { seen: number; new: number },
      };
      if (input.op === "purchases_push") return json(await pushPurchasingBatch(pstore, sage, conn.settings, input.limit ?? 25));
      if (conn.settings.purchasing?.pull === "off") return json({ error: "Pulling suppliers from Sage is switched off for this connection." }, 400);
      return json({ pulled: await pullPurchasing(pstore, sage) });
    }

    const store: SyncStore = {
      pending: async (limit) => ((await must("integration_pending", { ...base, p_limit: limit })) as { items: PendingItem[] }).items,
      record: (item, ok, externalId, message) => must("integration_record_result", { ...base, p_entity_type: item.entity_type, p_local_id: item.local_id, p_direction: "push", p_ok: ok, p_external_id: externalId ?? null, p_message: message, p_details: {} }),
      receipt: async (r, currency) => ((await must("integration_record_pulled_receipt", { ...base, p_external_id: r.externalId, p_customer_external_id: r.customerExternalId,
        p_payment_date: r.date, p_amount: r.amount, p_currency: currency, p_reference: r.reference })) as { status: string }).status,
    };
    if (input.op === "push") return json(await pushBatch(store, sage, conn.settings, input.limit ?? 25));
    if (conn.settings.sync?.payments_in !== "pull") return json({ error: "Pulling receipts from Sage is switched off for this connection." }, 400);
    return json({ counts: await pullReceipts(store, sage, conn) });
  } catch (e) {
    if (e instanceof PublicError) return json({ error: /denied/i.test(e.message) ? "You don't have access to Sage sync here." : e.message }, e.status);
    return json({ error: sageFailureText(e) }, 502);
  }
}
