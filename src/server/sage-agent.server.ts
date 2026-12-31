import { z } from "zod/v4";
import { NO_STORE } from "@/server/no-store";
import { checkAddressLimit, publicDbMessage, readBodyLimited, tooLarge, type DbError } from "@/server/http.server";

/**
 * POST /api/public/sage-agent — for the Sage 50 / Pastel sync agent installed on STGL's Sage
 * computer (Pastel has no web API, so the agent talks to Pastel locally and to us over HTTPS).
 * Auth: "Authorization: Bearer stgl_sage_…" — a per-connection token issued in Financials → Sage,
 * stored only as a hash. The agent_* functions (migration 0017, service role only) resolve the
 * connection from the token themselves, so this route adds no access of its own.
 * Protocol and payloads: docs/integrations/sage-sync.md.
 */
const Input = z.discriminatedUnion("op", [
  z.object({ op: z.literal("pending"), limit: z.number().int().min(1).max(200).optional() }),
  z.object({ op: z.literal("result"), entityType: z.enum(["customer", "item", "invoice", "credit_note", "payment"]), localId: z.guid(),
    ok: z.boolean(), externalId: z.string().trim().max(100).nullable().optional(), message: z.string().max(2000).optional(), details: z.record(z.string(), z.unknown()).optional() }),
  z.object({ op: z.literal("receipt"), externalId: z.string().trim().min(1).max(100), customerExternalId: z.string().trim().min(1).max(100),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), amount: z.number().positive(), currency: z.string().trim().max(3).nullable().optional(), reference: z.string().max(200).nullable().optional() }),
]);

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- functions added in 0017; types regenerate after it is applied
type Rpc = (fn: string, args: Record<string, unknown>) => Promise<{ data: any; error: DbError | null }>;

export async function handleSageAgent(request: Request, rpcOverride?: Rpc) {
  const token = /^Bearer\s+(stgl_sage_[a-f0-9]{64})$/i.exec(request.headers.get("Authorization") ?? "")?.[1];
  if (!token) return json({ error: "Agent token missing or malformed" }, 401);
  const text = await readBodyLimited(request, 20000);
  if (text === null) return tooLarge();
  let input: z.infer<typeof Input>;
  try { input = Input.parse(JSON.parse(text)); } catch { return json({ error: "Bad request" }, 400); }

  let rpc = rpcOverride;
  if (!rpc) {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    rpc = supabaseAdmin.rpc.bind(supabaseAdmin) as unknown as Rpc;
  }
  const limited = await checkAddressLimit(rpc, request, "sage_agent");
  if (limited) return limited;
  const { data, error } = input.op === "pending"
    ? await rpc("agent_integration_pending", { p_token: token, p_limit: input.limit ?? 50 })
    : input.op === "result"
      ? await rpc("agent_integration_record_result", { p_token: token, p_entity_type: input.entityType, p_local_id: input.localId, p_ok: input.ok,
          p_external_id: input.externalId ?? null, p_message: input.message ?? (input.ok ? "Created in Sage 50 / Pastel" : "Failed in Sage 50 / Pastel"), p_details: input.details ?? {} })
      : await rpc("agent_integration_pulled_receipt", { p_token: token, p_external_id: input.externalId, p_customer_external_id: input.customerExternalId,
          p_payment_date: input.date, p_amount: input.amount, p_currency: input.currency ?? null, p_reference: input.reference ?? null });
  if (error) {
    const denied = /not recognised|not switched on|42501/i.test(error.message);
    return json({ error: denied ? "This agent token is not accepted. Issue a new one in Financials → Sage." : publicDbMessage(error, "The record could not be saved. Try again.") }, denied ? 403 : 400);
  }
  return json(data);
}
