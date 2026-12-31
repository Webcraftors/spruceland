import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod/v3";
import { toolsFor, findTool, jsonSchemaOf, clip, type Portal, type Rpc, type ToolContext } from "@/lib/assistant/tools";
import { systemPrompt } from "@/lib/assistant/prompt";
import { mergeConsecutive, pageBlock, lastText, titleFrom } from "@/lib/assistant/history";
import { userClientFromRequest, NO_STORE } from "@/server/user-client.server";

/**
 * POST /api/public/assistant. Two operations, both run as the signed-in user:
 *  - "turn": one user message → Claude with the person's tools → reply (+ any proposed changes).
 *  - "decide": the person confirms or rejects a proposed change; on confirm the server runs it.
 * The Anthropic key lives only on the server (ANTHROPIC_API_KEY). The model and effort come from
 * assistant_settings (migration 0016). Conversation history is stored append-only in the database and
 * replayed exactly, thinking blocks included.
 */

const MAX_ITERATIONS = 8;
const MAX_ATTACHMENT_BYTES = 4_500_000;
// Models that accept the server-side refusal fallback (`fallbacks: "default"`).
const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-fable-5-2", "claude-fable-5-1", "claude-opus-5", "claude-sonnet-5-5"]);

const Attachment = z.object({ name: z.string().max(200), media_type: z.string().max(100), data: z.string().max(Math.ceil(MAX_ATTACHMENT_BYTES * 1.37)) });
const TurnInput = z.object({
  op: z.literal("turn"),
  organizationId: z.string().uuid(),
  portal: z.enum(["staff", "client", "super_admin"]),
  conversationId: z.string().uuid().nullable().optional(),
  message: z.string().trim().min(1).max(8000),
  page: z.object({ path: z.string().max(300), title: z.string().max(300), text: z.string().max(12000).optional(), entity: z.record(z.string(), z.string().max(200)).optional() }).optional(),
  attachment: Attachment.nullable().optional(),
});
const DecideInput = z.object({ op: z.literal("decide"), organizationId: z.string().uuid(), portal: z.enum(["staff", "client", "super_admin"]), actionId: z.string().uuid(), decision: z.enum(["confirm", "reject"]) });

type Content = Anthropic.Beta.Messages.BetaMessageContentParam;
interface Msg { role: "user" | "assistant"; content: Content }
interface TurnContext { enabled: boolean; writes_enabled: boolean; model: string; effort: "low" | "medium" | "high"; extra_instructions: string | null; monthly_token_limit: number; month_usage: number; organization: { id: string; name: string; type: string }; user: { id: string; full_name: string | null } }
interface StoredAction { id: string; tool_name: string; summary: string; status: string; input: unknown; result?: unknown; error?: string | null }

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });

export async function handleAssistant(request: Request) {
  const auth = await userClientFromRequest(request, 7_000_000);
  if (auth instanceof Response) return auth;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- assistant functions arrive with 0016; types regenerate after it is applied
  const rpc: Rpc = async (fn, args) => { const { data, error } = await (auth.client.rpc as any)(fn, args); if (error) throw new Error(error.message); return data; };
  let body: unknown;
  try { body = JSON.parse(auth.body); } catch { return json({ error: "Bad request" }, 400); }
  const op = (body as { op?: string })?.op;
  try {
    if (op === "decide") return await decide(DecideInput.parse(body), rpc);
    if (op === "turn") return await turn(TurnInput.parse(body), rpc);
    return json({ error: "Unknown operation" }, 400);
  } catch (e) {
    if (e instanceof z.ZodError) return json({ error: "Check the message and attachment (one file up to 4.5 MB)." }, 400);
    if (e instanceof Anthropic.APIError) return json({ error: e.status === 429 ? "The assistant is busy. Try again in a minute." : "The assistant could not answer just now. Try again." }, 502);
    const msg = e instanceof Error ? e.message : "Something went wrong.";
    return json({ error: /denied|42501/i.test(msg) ? "You don't have access to the assistant here." : msg }, 400);
  }
}

async function turn(input: z.infer<typeof TurnInput>, rpc: Rpc) {
  const ctx = (await rpc("assistant_turn_context", { p_organization_id: input.organizationId, p_portal: input.portal })) as TurnContext;
  if (!ctx.enabled) return json({ error: "The assistant is turned off for your organization." }, 403);
  if (ctx.monthly_token_limit > 0 && ctx.month_usage >= ctx.monthly_token_limit) return json({ error: "Your organization has used this month's assistant allowance. An administrator can raise it in Assistant settings." }, 429);
  const apiKey = process.env["ANTHROPIC_API_KEY"];
  if (!apiKey) return json({ error: "The assistant isn't set up yet: the server needs its Anthropic API key (ANTHROPIC_API_KEY).", setup: true }, 503);

  const conversationId = input.conversationId ?? ((await rpc("assistant_start_conversation", { p_organization_id: input.organizationId, p_portal: input.portal, p_title: null })) as { id: string }).id;
  const convo = (await rpc("assistant_get_conversation", { p_conversation_id: conversationId })) as { portal: Portal; organization_id: string; messages: { role: "user" | "assistant"; content: Content }[] };
  if (convo.portal !== input.portal || convo.organization_id !== input.organizationId) return json({ error: "That conversation belongs to a different workspace." }, 400);

  const tools = toolsFor(input.portal, ctx.writes_enabled);
  const toolDefs: Anthropic.Beta.Messages.BetaTool[] = tools.map((t) => ({ name: t.name, description: `${t.kind === "write" ? "[CHANGE: proposed to the user, runs only after they confirm] " : ""}${t.description}`, input_schema: jsonSchemaOf(t) as Anthropic.Beta.Messages.BetaTool.InputSchema, eager_input_streaming: true }));
  const toolCtx: ToolContext = { organizationId: input.organizationId, portal: input.portal, rpc };

  const userContent: Anthropic.Beta.Messages.BetaContentBlockParam[] = [];
  if (input.attachment) {
    const a = input.attachment;
    if (Math.floor(a.data.length * 3 / 4) > MAX_ATTACHMENT_BYTES) return json({ error: "That file is too large (4.5 MB at most)." }, 400);
    if (/^image\/(png|jpeg|gif|webp)$/.test(a.media_type)) userContent.push({ type: "image", source: { type: "base64", media_type: a.media_type as "image/png", data: a.data } });
    else if (a.media_type === "application/pdf") userContent.push({ type: "document", title: a.name, source: { type: "base64", media_type: "application/pdf", data: a.data } });
    else if (/^text\/(plain|csv)$/.test(a.media_type)) userContent.push({ type: "document", title: a.name, source: { type: "text", media_type: "text/plain", data: new TextDecoder().decode(Uint8Array.from(atob(a.data), (ch) => ch.charCodeAt(0))) } });
    else return json({ error: "Attach a PDF, an image (PNG, JPG, GIF, WebP) or a text/CSV file." }, 400);
  }
  if (input.page) userContent.push({ type: "text", text: pageBlock(input.page) });
  userContent.push({ type: "text", text: input.message });

  const history: Msg[] = convo.messages.map((m) => ({ role: m.role, content: m.content }));
  const fresh: Msg[] = [{ role: "user", content: userContent }];
  const usagePer: (Record<string, unknown> | undefined)[] = [undefined];
  const proposed: StoredAction[] = [];
  const [stable, personal] = systemPrompt({ portal: input.portal, orgName: ctx.organization.name, userName: ctx.user.full_name ?? "a team member", extra: ctx.extra_instructions, writesEnabled: ctx.writes_enabled && input.portal !== "client", today: new Date().toLocaleDateString("en-GB", { timeZone: "Africa/Lusaka", weekday: "long", day: "numeric", month: "long", year: "numeric" }) });

  const client = new Anthropic({ apiKey });
  let final: Anthropic.Beta.Messages.BetaMessage | null = null;
  let parseRetries = 0;
  for (let i = 0; i < MAX_ITERATIONS; i++) {
    const stream = client.beta.messages.stream({
      model: ctx.model, max_tokens: 16000,
      thinking: { type: "adaptive" },
      output_config: { effort: ctx.effort },
      system: [{ type: "text", text: stable }, { type: "text", text: personal }],
      tools: toolDefs,
      messages: mergeConsecutive([...history, ...fresh]) as Anthropic.Beta.Messages.BetaMessageParam[],
      cache_control: { type: "ephemeral" },
      ...(FALLBACK_MODELS.has(ctx.model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    });
    let msg: Anthropic.Beta.Messages.BetaMessage;
    try { msg = await stream.finalMessage(); parseRetries = 0; }
    catch (e) { if (e instanceof Anthropic.APIError || parseRetries++ >= 2) throw e; i--; continue; }
    final = msg;
    fresh.push({ role: "assistant", content: msg.content as unknown as Content });
    usagePer.push({ input_tokens: msg.usage.input_tokens + (msg.usage.cache_read_input_tokens ?? 0) + (msg.usage.cache_creation_input_tokens ?? 0), output_tokens: msg.usage.output_tokens, model: msg.model });
    if (msg.stop_reason === "pause_turn") continue;
    if (msg.stop_reason !== "tool_use") break;

    const results: Anthropic.Beta.Messages.BetaToolResultBlockParam[] = [];
    for (const block of msg.content) {
      if (block.type !== "tool_use") continue;
      const t = tools.find((x) => x.name === block.name);
      if (!t) { results.push({ type: "tool_result", tool_use_id: block.id, is_error: true, content: "That tool is not available to this person." }); continue; }
      const parsed = t.schema.safeParse(block.input);
      if (!parsed.success) { results.push({ type: "tool_result", tool_use_id: block.id, is_error: true, content: `Invalid input: ${parsed.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; ").slice(0, 500)}` }); continue; }
      if (t.kind === "read") {
        try { results.push({ type: "tool_result", tool_use_id: block.id, content: clip(await t.run(parsed.data, toolCtx)) }); }
        catch (e) { results.push({ type: "tool_result", tool_use_id: block.id, is_error: true, content: e instanceof Error ? e.message.slice(0, 500) : "Lookup failed" }); }
        continue;
      }
      try {
        const action = (await rpc("assistant_propose_action", { p_conversation_id: conversationId, p_tool_name: t.name, p_tool_use_id: block.id, p_input: parsed.data, p_summary: t.summarize?.(parsed.data) ?? t.name })) as StoredAction;
        proposed.push(action);
        results.push({ type: "tool_result", tool_use_id: block.id, content: `Proposal ${action.id} is shown to the user for confirmation. It has NOT been carried out. Tell them briefly what you prepared and ask them to confirm it in the panel.` });
      } catch (e) {
        results.push({ type: "tool_result", tool_use_id: block.id, is_error: true, content: e instanceof Error ? e.message.slice(0, 500) : "Could not propose this change" });
      }
    }
    fresh.push({ role: "user", content: results });
    usagePer.push(undefined);
  }

  // Keep the stored history well-formed: a turn that ended on tool calls gets a closing note.
  if (final?.stop_reason === "tool_use") {
    const lastResults = fresh[fresh.length - 1];
    if (lastResults?.role !== "user") fresh.push({ role: "user", content: final.content.filter((b) => b.type === "tool_use").map((b) => ({ type: "tool_result" as const, tool_use_id: (b as { id: string }).id, is_error: true, content: "Stopped: too many steps in one turn." })) });
  }
  await rpc("assistant_append_messages", { p_conversation_id: conversationId, p_messages: fresh.map((m, i) => ({ role: m.role, content: m.content, ...(usagePer[i] ? { usage: usagePer[i] } : {}) })), p_usage: { title: titleFrom(input.message) } });

  const refused = final?.stop_reason === "refusal";
  return json({
    conversationId,
    reply: refused ? "I can't help with that request." : lastText(final?.content ?? []) || (proposed.length ? "I've prepared the change below. Please review it." : "I couldn't finish that. Try asking in a different way."),
    actions: proposed.map((a) => ({ id: a.id, tool: a.tool_name, summary: a.summary, status: a.status })),
  });
}

async function decide(input: z.infer<typeof DecideInput>, rpc: Rpc) {
  const action = (await rpc("assistant_decide_action", { p_action_id: input.actionId, p_decision: input.decision })) as StoredAction & { conversation_id: string; organization_id: string };
  if (input.decision === "reject") {
    await rpc("assistant_append_messages", { p_conversation_id: action.conversation_id, p_messages: [{ role: "user", content: [{ type: "text", text: `[The user declined proposal ${action.id}: ${action.summary}]` }] }], p_usage: {} });
    return json({ action: { id: action.id, status: "rejected", summary: action.summary } });
  }
  const t = findTool(action.tool_name);
  const parsed = t?.kind === "write" ? t.schema.safeParse(action.input) : null;
  let ok = false; let result: unknown = null; let error: string | null = null;
  if (!t || !parsed?.success) error = "This change can no longer be run. Ask the assistant again.";
  else {
    // Runs in the organization the proposal was made in (not whatever the browser sent), as this user.
    try { result = await t.run(parsed.data, { organizationId: action.organization_id, portal: "staff", rpc }); ok = true; }
    catch (e) { error = e instanceof Error ? e.message : "The change failed."; }
  }
  const done = (await rpc("assistant_finish_action", { p_action_id: action.id, p_ok: ok, p_result: ok ? summarizeResult(result) : null, p_error: error })) as StoredAction;
  await rpc("assistant_append_messages", { p_conversation_id: action.conversation_id, p_messages: [{ role: "user", content: [{ type: "text", text: ok ? `[The user confirmed proposal ${action.id} and it ran: ${action.summary}. Result: ${clip(summarizeResult(result), 2000)}]` : `[The user confirmed proposal ${action.id} but it failed: ${error}]` }] }], p_usage: {} });
  return json({ action: { id: done.id, status: done.status, summary: action.summary, error, result: ok ? summarizeResult(result) : null } });
}

/** Keep only identifying fields of a result (number, id, status, totals) for the record and the card. */
function summarizeResult(r: unknown): Record<string, unknown> {
  if (!r || typeof r !== "object") return { value: r ?? null };
  const o = r as Record<string, unknown>;
  const keep = ["id", "number", "receipt_number", "status", "document_type", "total", "currency", "client_name", "name"];
  return Object.fromEntries(keep.filter((k) => k in o).map((k) => [k, o[k]]));
}

