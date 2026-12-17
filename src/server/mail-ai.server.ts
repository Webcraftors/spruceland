import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod/v4";
import { MAIL_AI_SYSTEM, MailAiResult, mailAiPrompt, type MailAiSettings } from "@/lib/mail/ai";
import { userClientFromRequest, NO_STORE } from "@/server/user-client.server";

/**
 * Email AI pass. Runs from the scheduled route /api/public/cron/mail-ai and, for one conversation,
 * from POST /api/public/mail-ai ("Summarise now", as a signed-in person who can read it).
 * The queue, the candidates, the monthly limit (shared with the assistant) and the checks on what
 * the model returns all live in the database (mail_ai_queue / mail_ai_record, migration 0018).
 * Needs ANTHROPIC_API_KEY (same key as the assistant).
 */
type Rpc = (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
export interface MailAiDeps {
  rpc: Rpc;
  // Returns the parsed result and usage; injected in tests.
  ask?: (model: string, effort: MailAiSettings["effort"], prompt: string) => Promise<{ result: MailAiResult | null; model: string; input_tokens: number; output_tokens: number; refused?: boolean }>;
  apiKey?: string;
}
interface QueueItem { thread: { id: string }; [k: string]: unknown }
interface Queue { settings: MailAiSettings; items: QueueItem[]; reason: string | null }

const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-fable-5-2", "claude-fable-5-1", "claude-opus-5", "claude-sonnet-5-5"]);

function claudeAsk(apiKey: string): NonNullable<MailAiDeps["ask"]> {
  const client = new Anthropic({ apiKey });
  return async (model, effort, prompt) => {
    const msg = await client.beta.messages.parse({
      model, max_tokens: 8000,
      thinking: { type: "adaptive" },
      output_config: { effort, format: betaZodOutputFormat(MailAiResult) },
      system: [{ type: "text", text: MAIL_AI_SYSTEM, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: prompt }],
      ...(FALLBACK_MODELS.has(model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    });
    const input = msg.usage.input_tokens + (msg.usage.cache_read_input_tokens ?? 0) + (msg.usage.cache_creation_input_tokens ?? 0);
    return { result: msg.stop_reason === "refusal" ? null : (msg.parsed_output ?? null), refused: msg.stop_reason === "refusal", model: msg.model, input_tokens: input, output_tokens: msg.usage.output_tokens };
  };
}

async function adminRpc(): Promise<Rpc> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 0018 functions; types regenerate after it is applied
  return async (fn, args) => { const { data, error } = await (supabaseAdmin.rpc as any)(fn, args); return { data, error }; };
}

export async function runMailAi(opts: { threadId?: string; limit?: number } = {}, injected?: MailAiDeps) {
  const rpc = injected?.rpc ?? (await adminRpc());
  const apiKey = injected?.apiKey ?? process.env["ANTHROPIC_API_KEY"];
  if (!injected?.ask && !apiKey) return { processed: 0, failed: 0, skipped: "ANTHROPIC_API_KEY is not set" };
  const ask = injected?.ask ?? claudeAsk(apiKey!);
  const { data, error } = await rpc("mail_ai_queue", { p_limit: opts.limit ?? 10, p_thread_id: opts.threadId ?? null });
  if (error) throw new Error(error.message);
  const queue = data as Queue;
  if (queue.reason) return { processed: 0, failed: 0, skipped: queue.reason };
  let processed = 0, failed = 0;
  for (const item of queue.items) {
    const threadId = item.thread.id;
    let usage = { model: queue.settings.model, input_tokens: 0, output_tokens: 0 };
    try {
      const r = await ask(queue.settings.model, queue.settings.effort, mailAiPrompt(item, queue.settings));
      usage = { model: r.model, input_tokens: r.input_tokens, output_tokens: r.output_tokens };
      if (!r.result) throw new Error(r.refused ? "The AI declined this conversation" : "The AI returned no usable answer");
      const rec = await rpc("mail_ai_record", { p_thread_id: threadId, p_result: r.result, p_run: usage });
      if (rec.error) throw new Error(rec.error.message);
      processed++;
    } catch (e) {
      failed++;
      const msg = e instanceof Anthropic.RateLimitError ? "AI busy (rate limit); try again later" : e instanceof Anthropic.APIError ? `AI error ${e.status ?? ""}`.trim() : e instanceof Error ? e.message : "AI pass failed";
      await rpc("mail_ai_fail", { p_thread_id: threadId, p_error: msg, p_run: usage });
    }
  }
  return { processed, failed, skipped: null };
}

const NowInput = z.object({ organizationId: z.guid(), threadId: z.guid() });

/** "Summarise now": the person must be able to read the conversation (checked by mail_request_ai as them). */
export async function handleMailAiNow(request: Request, injected?: { userRpc?: Rpc; deps?: MailAiDeps }) {
  let userRpc = injected?.userRpc;
  let body: string;
  if (!userRpc) {
    const auth = await userClientFromRequest(request, 2000);
    if (auth instanceof Response) return auth;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 0018 functions
    userRpc = async (fn, args) => { const { data, error } = await (auth.client.rpc as any)(fn, args); return { data, error }; };
    body = auth.body;
  } else body = await request.text();
  let input: z.infer<typeof NowInput>;
  try { input = NowInput.parse(JSON.parse(body)); } catch { return Response.json({ error: "Bad request" }, { status: 400, headers: NO_STORE }); }
  const queued = await userRpc("mail_request_ai", { p_organization_id: input.organizationId, p_thread_id: input.threadId });
  if (queued.error) return Response.json({ error: /denied|42501/i.test(queued.error.message) ? "You can't read this conversation." : queued.error.message }, { status: 403, headers: NO_STORE });
  try {
    const out = await runMailAi({ threadId: input.threadId, limit: 1 }, injected?.deps);
    if (out.skipped === "off") return Response.json({ error: "Email AI is switched off. An administrator can turn it on in Mail → Settings." }, { status: 409, headers: NO_STORE });
    if (out.skipped === "limit") return Response.json({ error: "This month's AI allowance is used up." }, { status: 429, headers: NO_STORE });
    if (out.skipped) return Response.json({ error: "Email AI isn't set up yet: the server needs its Anthropic API key (ANTHROPIC_API_KEY).", setup: true }, { status: 503, headers: NO_STORE });
    return Response.json(out, { headers: NO_STORE });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "AI pass failed" }, { status: 500, headers: NO_STORE });
  }
}
