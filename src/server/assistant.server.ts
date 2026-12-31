import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod/v3";
import { toolsFor, findTool, jsonSchemaOf, clip, RELEASED_WRITE_TOOLS, type Portal, type Rpc, type ToolContext } from "@/lib/assistant/tools";
import { systemPrompt } from "@/lib/assistant/prompt";
import { pageBlock, recentHistory, lastText, titleFrom, type StoredBlock, type StoredMessage } from "@/lib/assistant/history";
import { replySettings, LARGE_RESULT_CHARS } from "@/lib/assistant/model";
import { userClientFromRequest, NO_STORE } from "@/server/user-client.server";
import { serverWriter, type ServerWrite } from "@/server/assistant-signing.server";

/**
 * POST /api/public/assistant. Two operations, both run as the signed-in user:
 *  - "turn": one user message → Claude with the person's tools → reply (+ any proposed changes).
 *  - "decide": the person confirms or rejects a proposed change; on confirm the server runs it.
 * Rules: docs/security/security-standard.md. Limits, budget, model and effort come from the database
 * (the signed begin_turn entry, migration 0021). Every tool call is logged before its result is used; if the
 * log can't be written, the turn stops. Server secrets: ANTHROPIC_API_KEY, ASSISTANT_SIGNING_SECRET.
 */

const MAX_ITERATIONS = 8;
const MAX_ATTACHMENT_BYTES = 4_500_000;

const Attachment = z.object({ name: z.string().max(200), media_type: z.string().max(100), data: z.string().max(Math.ceil(MAX_ATTACHMENT_BYTES * 1.37)) });
const Portals = z.enum(["staff", "client", "super_admin"]);
const PageRecord = z.object({ type: z.string().max(40), id: z.string().max(100), label: z.string().max(200) });
const TurnInput = z.object({
  op: z.literal("turn"),
  organizationId: z.string().uuid(),
  portal: Portals,
  conversationId: z.string().uuid().nullable().optional(),
  message: z.string().trim().min(1).max(8000),
  page: z.object({ path: z.string().max(300), title: z.string().max(300), text: z.string().max(12000).optional(), record: PageRecord.optional(), lastOpened: PageRecord.optional() }).optional(),
  attachment: Attachment.nullable().optional(),
});
const DecideInput = z.object({ op: z.literal("decide"), organizationId: z.string().uuid(), portal: Portals, actionId: z.string().uuid(), decision: z.enum(["confirm", "reject"]) });

type BetaBlock = Anthropic.Beta.Messages.BetaContentBlockParam;
type BetaMsg = Anthropic.Beta.Messages.BetaMessageParam;
interface TurnStart {
  blocked?: "off" | "minute" | "day" | "budget"; limit?: number;
  turn_id: string; model: string; effort: "low" | "medium" | "high"; extra_instructions: string | null;
  enabled_write_tools: string[]; roles: string[]; permissions: string[];
  organization: { id: string; name: string }; user: { id: string; full_name: string | null };
}
interface StoredAction { id: string; tool_name: string; summary: string; status: string; input: unknown; result?: unknown; error?: string | null }
interface LogEntry { tool: string; kind: "read" | "write" | "unknown"; arguments: unknown; outcome: "ok" | "failed" | "refused" | "proposed" | "approved" | "declined" | "executed"; error?: string }
interface ModelCall { model: string; input: number; cache_read: number; cache_write: number; output: number }

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });
const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback).slice(0, 500);
/** A refusal from the database. `code` tells messages written for people from raw database errors. */
class DbError extends Error { constructor(message: string, readonly code?: string) { super(message); } }
/** Text that may be shown to the person or the model. Raw database text goes only to the server's own log. */
function safeText(e: unknown, fallback: string) {
  if (e instanceof DbError && ["P0001", "22023", "42501", "55000"].includes(e.code ?? "") && !/^permission denied for /i.test(e.message)) return e.message.slice(0, 500);
  console.error("assistant error", errorText(e, ""));
  return fallback;
}
const notReady = (secret: string) => json({ error: `The assistant isn't set up yet: the server needs ${secret}.`, setup: true }, 503);

export async function handleAssistant(request: Request) {
  const auth = await userClientFromRequest(request, 7_000_000);
  if (auth instanceof Response) return auth;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- assistant functions arrive with 0016 and 0021; types regenerate after they are applied
  const rpc: Rpc = async (fn, args) => { const { data, error } = await (auth.client.rpc as any)(fn, args); if (error) throw new DbError(error.message, error.code); return data; };
  let body: unknown;
  try { body = JSON.parse(auth.body); } catch { return json({ error: "Bad request" }, 400); }
  const op = (body as { op?: string } | null)?.op;
  const secret = process.env["ASSISTANT_SIGNING_SECRET"];
  if (!secret) return notReady("its signing secret (ASSISTANT_SIGNING_SECRET)");
  const write = serverWriter(rpc, auth.userId, secret);
  try {
    if (op === "decide") return await decide(DecideInput.parse(body), rpc, write);
    if (op === "turn") return await turn(TurnInput.parse(body), rpc, write);
    return json({ error: "Unknown operation" }, 400);
  } catch (e) {
    if (e instanceof z.ZodError) return json({ error: "Check the message and attachment (one file up to 4.5 MB)." }, 400);
    if (e instanceof Anthropic.APIError) return json({ error: e.status === 429 ? "The assistant is busy. Try again in a minute." : "The assistant could not answer just now. Try again." }, 502);
    if (e instanceof DbError && /signing key is not set|entry refused/i.test(e.message)) return notReady("the same signing secret as the database");
    if (e instanceof DbError && /denied/i.test(e.message)) return json({ error: "You don't have access to the assistant here." }, 403);
    return json({ error: safeText(e, "The assistant could not finish that. Try again.") }, 400);
  }
}

function blockedResponse(b: TurnStart) {
  if (b.blocked === "off") return json({ error: "The assistant is turned off for your organization." }, 403);
  if (b.blocked === "minute") return json({ error: `That's ${b.limit} messages in a minute, which is the limit. Try again shortly.` }, 429);
  if (b.blocked === "day") return json({ error: `You've reached your limit of ${b.limit} assistant messages in 24 hours.` }, 429);
  return json({ error: "The assistant's budget for this month is used up. An Owner can raise it in Settings." }, 429);
}

function attachmentBlock(a: z.infer<typeof Attachment>): BetaBlock | string {
  if (Math.floor(a.data.length * 3 / 4) > MAX_ATTACHMENT_BYTES) return "That file is too large (4.5 MB at most).";
  if (/^image\/(png|jpeg|gif|webp)$/.test(a.media_type)) return { type: "image", source: { type: "base64", media_type: a.media_type as "image/png", data: a.data } };
  if (a.media_type === "application/pdf") return { type: "document", title: a.name, source: { type: "base64", media_type: "application/pdf", data: a.data } };
  if (/^text\/(plain|csv)$/.test(a.media_type)) return { type: "document", title: a.name, source: { type: "text", media_type: "text/plain", data: new TextDecoder().decode(Uint8Array.from(atob(a.data), (ch) => ch.charCodeAt(0))) } };
  return "Attach a PDF, an image (PNG, JPG, GIF, WebP) or a text/CSV file.";
}

async function turn(input: z.infer<typeof TurnInput>, rpc: Rpc, write: ServerWrite) {
  const apiKey = process.env["ANTHROPIC_API_KEY"];
  if (!apiKey) return notReady("its Anthropic API key (ANTHROPIC_API_KEY)");
  const file = input.attachment ? attachmentBlock(input.attachment) : null;
  if (typeof file === "string") return json({ error: file }, 400);

  const start = (await write("begin_turn", { organization_id: input.organizationId, portal: input.portal })) as TurnStart;
  if (start.blocked) return blockedResponse(start);

  const conversationId = input.conversationId ?? ((await rpc("assistant_start_conversation", { p_organization_id: input.organizationId, p_portal: input.portal, p_title: null })) as { id: string }).id;
  const convo = (await rpc("assistant_get_conversation", { p_conversation_id: conversationId })) as { portal: Portal; organization_id: string; messages: StoredMessage[] };
  if (convo.portal !== input.portal || convo.organization_id !== input.organizationId) return json({ error: "That conversation belongs to a different workspace." }, 400);

  const tools = toolsFor(input.portal, start.enabled_write_tools);
  const toolDefs: Anthropic.Beta.Messages.BetaTool[] = tools.map((t) => ({ name: t.name, description: `${t.kind === "write" ? "[CHANGE: proposed to the user, runs only after they confirm] " : ""}${t.description}`, input_schema: jsonSchemaOf(t) as Anthropic.Beta.Messages.BetaTool.InputSchema, eager_input_streaming: true }));
  const toolCtx: ToolContext = { organizationId: input.organizationId, portal: input.portal, rpc, pageText: input.page?.text };

  const { text: _pageText, ...page } = input.page ?? { path: "", title: "" };
  const userContent: BetaBlock[] = [];
  const userStored: StoredBlock[] = [];
  if (file && input.attachment) { userContent.push(file); userStored.push({ type: "attachment", title: input.attachment.name }); }
  if (input.page) { userContent.push({ type: "text", text: pageBlock(page) }); userStored.push({ type: "page", ...page }); }
  userContent.push({ type: "text", text: input.message }); userStored.push({ type: "text", text: input.message });

  const messages: BetaMsg[] = [...recentHistory(convo.messages), { role: "user", content: userContent }];
  const stored: { role: "user" | "assistant"; content: StoredBlock[] }[] = [{ role: "user", content: userStored }];
  const proposed: StoredAction[] = [];
  const calls: ModelCall[] = [];
  const reply = replySettings(start.model);
  const [stable, personal] = systemPrompt({
    portal: input.portal, orgName: start.organization.name, userName: start.user.full_name ?? "a team member", roles: start.roles, permissions: start.permissions,
    extra: start.extra_instructions, writesEnabled: tools.some((t) => t.kind === "write"),
    today: new Date().toLocaleDateString("en-GB", { timeZone: "Africa/Lusaka", weekday: "long", day: "numeric", month: "long", year: "numeric" }),
  });

  const client = new Anthropic({ apiKey });
  let final: Anthropic.Beta.Messages.BetaMessage | null = null;
  let maxTokens = reply.maxTokens;
  let parseRetries = 0;
  let unmetered = false; // a reply broke off without a usage count
  try {
    for (let i = 0; i < MAX_ITERATIONS; i++) {
      const stream = client.beta.messages.stream({
        model: start.model, max_tokens: maxTokens,
        thinking: reply.thinking,
        output_config: { effort: start.effort },
        system: [{ type: "text", text: stable, cache_control: { type: "ephemeral" } }, { type: "text", text: personal }],
        tools: toolDefs,
        messages,
        cache_control: { type: "ephemeral" },
        ...(reply.fallbacks ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      });
      let msg: Anthropic.Beta.Messages.BetaMessage;
      try { msg = await stream.finalMessage(); parseRetries = 0; }
      catch (e) { if (!(e instanceof Anthropic.APIError && e.status)) unmetered = true; if (e instanceof Anthropic.APIError || parseRetries++ >= 2) throw e; i--; continue; }
      calls.push({ model: msg.model, input: msg.usage.input_tokens, cache_read: msg.usage.cache_read_input_tokens ?? 0, cache_write: msg.usage.cache_creation_input_tokens ?? 0, output: msg.usage.output_tokens });
      final = msg;
      // Cut off before saying anything: ask once more with more room. Nothing from a cut-off reply runs.
      if (msg.stop_reason === "max_tokens" && !lastText(msg.content) && maxTokens < reply.longMaxTokens) { maxTokens = reply.longMaxTokens; continue; }
      messages.push({ role: "assistant", content: msg.content as unknown as BetaBlock[] });
      const kept = msg.content.flatMap((b): StoredBlock[] => (b.type === "text" && b.text ? [{ type: "text", text: b.text }] : b.type === "tool_use" ? [{ type: "tool_use", id: b.id, name: b.name }] : []));
      if (kept.length) stored.push({ role: "assistant", content: kept });
      if (msg.stop_reason === "pause_turn") continue;
      if (msg.stop_reason !== "tool_use") break;

      const { results, log } = await runTools(msg.content, { tools, toolCtx, conversationId, write, proposed });
      await write("log_tools", { conversation_id: conversationId, turn_id: start.turn_id, entries: log });
      messages.push({ role: "user", content: results });
      if (results.some((r) => typeof r.content === "string" && r.content.length > LARGE_RESULT_CHARS)) maxTokens = reply.longMaxTokens;
    }
  } finally {
    // Paid for even when the turn failed. If nothing was counted but a reply broke off, the estimate held
    // at the start stands. A metering problem must not hide the original error.
    if (calls.length || !unmetered) await write("settle_usage", { turn_id: start.turn_id, calls }).catch((e) => console.error("assistant usage not recorded", errorText(e, "")));
  }

  await write("append_messages", { conversation_id: conversationId, messages: stored, title: titleFrom(input.message), ...(input.page ? { context: page } : {}) });

  const said = lastText(final?.content ?? []);
  const text = final?.stop_reason === "refusal" ? "I can't help with that request."
    : said ? (final?.stop_reason === "max_tokens" ? `${said}… (cut short; ask for a narrower answer)` : said)
    : proposed.length ? "I've prepared the change below. Please review it."
    : "I couldn't finish that. Try asking in a different way.";
  return json({ conversationId, reply: text, actions: proposed.map((a) => ({ id: a.id, tool: a.tool_name, summary: a.summary, status: a.status })) });
}

/** Run the lookups the model asked for and turn changes into proposals. Every request gets a log entry. */
async function runTools(content: Anthropic.Beta.Messages.BetaMessage["content"], c: { tools: ReturnType<typeof toolsFor>; toolCtx: ToolContext; conversationId: string; write: ServerWrite; proposed: StoredAction[] }) {
  const results: Anthropic.Beta.Messages.BetaToolResultBlockParam[] = [];
  const log: LogEntry[] = [];
  const fail = (id: string, message: string, entry: LogEntry) => { results.push({ type: "tool_result", tool_use_id: id, is_error: true, content: message }); log.push({ error: message, ...entry }); };
  for (const block of content) {
    if (block.type !== "tool_use") continue;
    const t = c.tools.find((x) => x.name === block.name);
    if (!t) { fail(block.id, "That tool is not available to this person.", { tool: block.name, kind: findTool(block.name)?.kind ?? "unknown", arguments: {}, outcome: "refused" }); continue; }
    const entry = { tool: t.name, kind: t.kind };
    const parsed = t.schema.safeParse(block.input);
    if (!parsed.success) { fail(block.id, `Invalid input: ${parsed.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; ").slice(0, 400)}`, { ...entry, arguments: {}, outcome: "refused" }); continue; }
    const args = { ...entry, arguments: parsed.data };
    try {
      if (t.kind === "read") {
        results.push({ type: "tool_result", tool_use_id: block.id, content: clip(await t.run(parsed.data, c.toolCtx)) });
        log.push({ ...args, outcome: "ok" });
      } else {
        const action = (await c.write("propose_action", { conversation_id: c.conversationId, tool: t.name, tool_use_id: block.id, input: parsed.data, summary: t.summarize?.(parsed.data) ?? t.name })) as StoredAction;
        c.proposed.push(action);
        results.push({ type: "tool_result", tool_use_id: block.id, content: `Proposal ${action.id} is shown to the user for confirmation. It has NOT been carried out. Tell them briefly what you prepared and ask them to confirm it in the panel.` });
        log.push({ ...args, outcome: "proposed" });
      }
    } catch (e) { fail(block.id, safeText(e, "That lookup failed."), { ...args, outcome: "failed", error: errorText(e, "Lookup failed") }); }
  }
  return { results, log };
}

async function decide(input: z.infer<typeof DecideInput>, rpc: Rpc, write: ServerWrite) {
  const action = (await write("decide_action", { action_id: input.actionId, decision: input.decision })) as StoredAction & { conversation_id: string; organization_id: string };
  const conversation_id = action.conversation_id;
  const log = (outcome: LogEntry["outcome"], error?: string | null) => write("log_tools", { conversation_id, turn_id: null, entries: [{ tool: action.tool_name, kind: "write", arguments: action.input, outcome, ...(error ? { error } : {}) }] });
  const note = (text: string) => write("append_messages", { conversation_id, messages: [{ role: "user", content: [{ type: "text", text }] }] });
  if (input.decision === "reject") {
    await note(`[The user declined proposal ${action.id}: ${action.summary}]`);
    return json({ action: { id: action.id, status: "rejected", summary: action.summary } });
  }
  // The database checked the switches again and logged the answer before returning.
  if (action.status !== "confirmed") return json({ action: { id: action.id, status: action.status, summary: action.summary, error: action.error ?? "This change can no longer be run.", result: null } });
  const t = findTool(action.tool_name);
  const parsed = t?.kind === "write" && RELEASED_WRITE_TOOLS.has(t.name) ? t.schema.safeParse(action.input) : null;
  let ok = false; let result: unknown = null; let error: string | null = null;
  if (!t || !parsed?.success) error = "This change can no longer be run. Ask the assistant again.";
  else {
    // Runs in the organization the proposal was made in (not whatever the browser sent), as this user.
    try { result = await t.run(parsed.data, { organizationId: action.organization_id, portal: "staff", rpc }); ok = true; }
    catch (e) { error = safeText(e, "The change failed."); }
  }
  const done = (await write("finish_action", { conversation_id, action_id: action.id, ok, result: ok ? summarizeResult(result) : null, error })) as StoredAction;
  await log(ok ? "executed" : "failed", error);
  await note(ok ? `[The user confirmed proposal ${action.id} and it ran: ${action.summary}. Result: ${clip(summarizeResult(result), 2000)}]` : `[The user confirmed proposal ${action.id} but it failed: ${error}]`);
  return json({ action: { id: done.id, status: done.status, summary: action.summary, error, result: ok ? summarizeResult(result) : null } });
}

/** Keep only identifying fields of a result (number, id, status, totals) for the record and the card. */
function summarizeResult(r: unknown): Record<string, unknown> {
  if (!r || typeof r !== "object") return { value: r ?? null };
  const o = r as Record<string, unknown>;
  const keep = ["id", "number", "receipt_number", "status", "document_type", "total", "currency", "client_name", "name"];
  return Object.fromEntries(keep.filter((k) => k in o).map((k) => [k, o[k]]));
}

