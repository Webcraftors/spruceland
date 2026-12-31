import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RELEASED_WRITE_TOOLS } from "@/lib/assistant/tools";

/**
 * The assistant's server loop against a scripted model and an in-memory stand-in for the database
 * functions (mocked network: no Anthropic call, no Supabase call). Checks the safety rules: reads run,
 * changes only become proposals, a proposal runs only after confirmation, clients cannot change data.
 */

const ORG = "00000000-0000-0000-0000-00000000a001";
const CLIENT_ORG = "00000000-0000-0000-0000-00000000c001";
const calls: { fn: string; args: Record<string, unknown> }[] = [];
const SECRET = "unit-test-signing-secret-0123456789";
const TURN = "55555555-5555-4555-8555-555555555555";
const log: Record<string, unknown>[] = [];
let blocked: string | null = null, model = "claude-opus-5-6", logFails = false, switchedOff = false, readError: Error | null = null, earlier: unknown[] = [];
let scripted: unknown[] = [];
let requests: Record<string, unknown>[] = [];
const store = { actions: new Map<string, Record<string, unknown>>(), messages: [] as unknown[] };

vi.mock("@/server/user-client.server", () => ({
  NO_STORE: {},
  userClientFromRequest: async (request: Request) => ({
    userId: "u1", body: await request.text(),
    client: { rpc: async (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); try { return { data: fakeDb(fn, args), error: null }; } catch (e) { return { data: null, error: { message: (e as Error).message, code: (e as { code?: string }).code } }; } } },
  }),
}));

vi.mock("@anthropic-ai/sdk", () => {
  class APIError extends Error { status = 500; }
  class Anthropic {
    static APIError = APIError;
    beta = { messages: { stream: (req: Record<string, unknown>) => { requests.push(structuredClone(req)); const next = scripted.shift(); return { finalMessage: async () => next }; } } };
  }
  return { default: Anthropic };
});

function fakeDb(fn: string, args: Record<string, unknown>): unknown {
  switch (fn) {
    case "assistant_server_write": return serverWrite(args);
    case "assistant_start_conversation": return { id: "11111111-1111-4111-8111-111111111111" };
    case "assistant_get_conversation": return { portal: args["p_conversation_id"] === "22222222-2222-4222-8222-222222222222" ? "client" : "staff", organization_id: args["p_conversation_id"] === "22222222-2222-4222-8222-222222222222" ? CLIENT_ORG : ORG, messages: earlier };
    case "list_sales_documents": if (readError) throw readError; return [{ id: "d1", number: "INV-2026-0001", total: 232 }];
    case "save_sales_document": return { id: "d2", number: null, status: "draft", total: 116 };
    default: return null;
  }
}

/** Stand-in for assistant_server_write: checks the signature the way the database does. */
function serverWrite(args: Record<string, unknown>): unknown {
  const text = args["p_payload"] as string;
  if (createHmac("sha256", SECRET).update(text).digest("hex") !== args["p_signature"]) throw new Error("Assistant entry refused");
  const b = JSON.parse(text) as Record<string, unknown>;
  expect(b["user_id"]).toBe("u1"); expect(b["nonce"]).toMatch(/^[0-9a-f-]{36}$/);
  const op = b["op"] as string; calls.push({ fn: `server:${op}`, args: b });
  if (op === "begin_turn") return blocked ? { blocked, limit: 10 } : { turn_id: TURN, model, effort: "low", extra_instructions: null, enabled_write_tools: ["draft_sales_document", "record_payment"], roles: ["Admin"], permissions: ["job.view"], organization: { id: b["organization_id"], name: "STGL" }, user: { id: "u1", full_name: "Ann" } };
  if (op === "decide_action") {
    const a = store.actions.get(b["action_id"] as string)!;
    if (switchedOff && b["decision"] === "confirm") { log.push({ outcome: "refused" }); return Object.assign(a, { status: "failed", error: "This kind of change has been switched off for the assistant." }); }
    log.push({ outcome: b["decision"] === "confirm" ? "approved" : "declined" });
    return Object.assign(a, { status: b["decision"] === "confirm" ? "confirmed" : "rejected" });
  }
  if (op === "log_tools") { if (logFails) throw new Error("log unavailable"); log.push(...(b["entries"] as Record<string, unknown>[])); return {}; }
  if (op === "append_messages") { store.messages.push(...(b["messages"] as unknown[])); return {}; }
  if (op === "propose_action") { const a = { id: "33333333-3333-4333-8333-333333333333", tool_name: b["tool"], input: b["input"], summary: b["summary"], status: "pending", conversation_id: b["conversation_id"], organization_id: ORG }; store.actions.set(a.id, a); return a; }
  if (op === "finish_action") { const a = store.actions.get(b["action_id"] as string)!; a["status"] = b["ok"] ? "executed" : "failed"; return a; }
  return {};
}

const msg = (content: unknown[], stop_reason: string) => ({ content, stop_reason, model, usage: { input_tokens: 10, output_tokens: 5 } });
const req = (body: Record<string, unknown>) => new Request("https://app.test/api/public/assistant", { method: "POST", body: JSON.stringify(body), headers: { Authorization: "Bearer t" } });

beforeEach(() => { calls.length = 0; scripted = []; requests = []; store.actions.clear(); store.messages.length = 0; process.env["ANTHROPIC_API_KEY"] = "test-key"; process.env["ASSISTANT_SIGNING_SECRET"] = SECRET; log.length = 0; blocked = null; model = "claude-opus-5-6"; logFails = false; switchedOff = false; readError = null; earlier = []; RELEASED_WRITE_TOOLS.clear(); });

describe("assistant server loop (mocked network)", () => {
  it("runs a read tool and returns the answer", async () => {
    const { handleAssistant } = await import("./assistant.server");
    scripted = [
      msg([{ type: "tool_use", id: "tu1", name: "list_sales_documents", input: { type: "invoice", status: "overdue" } }], "tool_use"),
      msg([{ type: "text", text: "One invoice is overdue: INV-2026-0001." }], "end_turn"),
    ];
    const res = await handleAssistant(req({ op: "turn", organizationId: ORG, portal: "staff", message: "Which invoices are overdue?", page: { path: "/financials", title: "Financials", text: "Secret page text" } }));
    const body = await res.json() as { reply: string; actions: unknown[] };
    expect(res.status).toBe(200);
    expect(body.reply).toContain("INV-2026-0001");
    expect(calls.find((c) => c.fn === "list_sales_documents")!.args["p_status"]).toBe("overdue");
    expect(requests[0]!["model"]).toBe("claude-opus-5-6");
    expect(requests[0]!["output_config"]).toEqual({ effort: "low" });
    expect(requests[0]!["fallbacks"]).toBe("default");
    expect(requests[0]!["max_tokens"]).toBe(1500);
    expect(log).toEqual([{ tool: "list_sales_documents", kind: "read", arguments: { type: "invoice", status: "overdue" }, outcome: "ok" }]);
    expect(store.messages).toHaveLength(3); // user, assistant(tool_use), assistant(text): no lookup results kept
    expect(JSON.stringify(store.messages)).not.toContain('"total"');
    expect(JSON.stringify(requests[0]!["messages"])).not.toContain("Secret page text");
    expect(JSON.stringify(store.messages)).not.toContain("Secret page text");
    const usage = calls.find((c) => c.fn === "server:settle_usage")!.args;
    expect(usage["turn_id"]).toBe(TURN); expect(usage["calls"]).toHaveLength(2);
  });

  it("a released change becomes a proposal and runs only after confirmation", async () => {
    RELEASED_WRITE_TOOLS.add("draft_sales_document");
    const { handleAssistant } = await import("./assistant.server");
    scripted = [
      msg([{ type: "tool_use", id: "tu2", name: "draft_sales_document", input: { document_type: "quote", client_organization_id: CLIENT_ORG, lines: [{ description: "Call-out", quantity: 1, unit_price: 100 }] } }], "tool_use"),
      msg([{ type: "text", text: "I've prepared a draft quotation. Please confirm." }], "end_turn"),
    ];
    const res = await handleAssistant(req({ op: "turn", organizationId: ORG, portal: "staff", message: "Quote Yalelo a call-out" }));
    const body = await res.json() as { actions: { id: string; status: string }[] };
    expect(body.actions).toHaveLength(1);
    expect(body.actions[0]!.status).toBe("pending");
    expect(calls.some((c) => c.fn === "save_sales_document")).toBe(false);

    const res2 = await handleAssistant(req({ op: "decide", organizationId: ORG, portal: "staff", actionId: body.actions[0]!.id, decision: "confirm" }));
    const b2 = await res2.json() as { action: { status: string } };
    expect(b2.action.status).toBe("executed");
    const save = calls.find((c) => c.fn === "save_sales_document")!;
    expect((save.args["p_header"] as Record<string, unknown>)["created_via"]).toBe("assistant");
    expect(save.args["p_organization_id"]).toBe(ORG);
    expect(log.map((l) => l["outcome"])).toEqual(["proposed", "approved", "executed"]);
  });

  it("a declined proposal never runs", async () => {
    const { handleAssistant } = await import("./assistant.server");
    store.actions.set("44444444-4444-4444-8444-444444444444", { id: "44444444-4444-4444-8444-444444444444", tool_name: "record_payment", input: {}, summary: "Record a payment", status: "pending", conversation_id: "c", organization_id: ORG });
    const res = await handleAssistant(req({ op: "decide", organizationId: ORG, portal: "staff", actionId: "44444444-4444-4444-8444-444444444444", decision: "reject" }));
    expect((await res.json() as { action: { status: string } }).action.status).toBe("rejected");
    expect(calls.some((c) => c.fn === "record_payment")).toBe(false);
    expect(log.map((l) => l["outcome"])).toEqual(["declined"]);
  });

  it("read-only stage: staff are offered no change tools, a forged one is refused, an old proposal can't run", async () => {
    const { handleAssistant } = await import("./assistant.server");
    scripted = [msg([{ type: "tool_use", id: "tu9", name: "record_payment", input: {} }], "tool_use"), msg([{ type: "text", text: "You can record it under Financials." }], "end_turn")];
    await handleAssistant(req({ op: "turn", organizationId: ORG, portal: "staff", message: "Record a payment" }));
    expect((requests[0]!["tools"] as { name: string }[]).map((t) => t.name)).not.toContain("record_payment");
    expect(log[0]).toMatchObject({ tool: "record_payment", kind: "write", outcome: "refused" });
    store.actions.set("44444444-4444-4444-8444-444444444444", { id: "44444444-4444-4444-8444-444444444444", tool_name: "record_payment", input: { client_organization_id: CLIENT_ORG, payment_date: "2026-12-31", amount: 5, currency: "ZMW" }, summary: "Record a payment", status: "pending", conversation_id: "c", organization_id: ORG });
    const res = await handleAssistant(req({ op: "decide", organizationId: ORG, portal: "staff", actionId: "44444444-4444-4444-8444-444444444444", decision: "confirm" }));
    expect((await res.json() as { action: { status: string } }).action.status).toBe("failed");
    expect(calls.some((c) => c.fn === "record_payment")).toBe(false);
  });

  it("a change switched off after it was proposed does not run", async () => {
    RELEASED_WRITE_TOOLS.add("record_payment"); switchedOff = true;
    const { handleAssistant } = await import("./assistant.server");
    store.actions.set("44444444-4444-4444-8444-444444444444", { id: "44444444-4444-4444-8444-444444444444", tool_name: "record_payment", input: { client_organization_id: CLIENT_ORG, payment_date: "2026-12-31", amount: 5, currency: "ZMW" }, summary: "Record a payment", status: "pending", conversation_id: "c", organization_id: ORG });
    const res = await handleAssistant(req({ op: "decide", organizationId: ORG, portal: "staff", actionId: "44444444-4444-4444-8444-444444444444", decision: "confirm" }));
    expect((await res.json() as { action: { status: string; error: string } }).action).toMatchObject({ status: "failed", error: expect.stringContaining("switched off") });
    expect(calls.some((c) => c.fn === "record_payment" || c.fn === "server:finish_action")).toBe(false);
    expect(log.map((l) => l["outcome"])).toEqual(["refused"]);
  });

  it("shows messages written for people, and keeps raw database text in the log only", async () => {
    const { handleAssistant } = await import("./assistant.server");
    const ask = async (message: string, code: string) => {
      requests = []; log.length = 0; readError = Object.assign(new Error(message), { code });
      scripted = [msg([{ type: "tool_use", id: "r", name: "list_sales_documents", input: { type: "invoice" } }], "tool_use"), msg([{ type: "text", text: "ok" }], "end_turn")];
      await handleAssistant(req({ op: "turn", organizationId: ORG, portal: "staff", message: "hi" }));
      return JSON.stringify(requests[1]!["messages"]);
    };
    expect(await ask("Finance access denied", "42501")).toContain("Finance access denied");
    expect(await ask('column "secret_col" does not exist', "42703")).not.toContain("secret_col");
    expect(log[0]!["error"]).toContain("secret_col");
    expect(await ask("permission denied for table payments", "42501")).not.toContain("payments");
    logFails = true; readError = null;
    scripted = [msg([{ type: "tool_use", id: "x", name: "get_my_access", input: {} }], "tool_use")];
    const res = await handleAssistant(req({ op: "turn", organizationId: ORG, portal: "staff", message: "hi" }));
    expect(JSON.stringify(await res.json())).not.toContain("log unavailable");
  });

  it("gives page text only when the model asks for it", async () => {
    const { handleAssistant } = await import("./assistant.server");
    scripted = [msg([{ type: "tool_use", id: "p", name: "read_current_page", input: {} }], "tool_use"), msg([{ type: "text", text: "Three rows." }], "end_turn")];
    await handleAssistant(req({ op: "turn", organizationId: ORG, portal: "staff", message: "Explain this page", page: { path: "/jobs", title: "Jobs", text: "Row <b>1</b>", record: { type: "job", id: "j1", label: "J-1" } } }));
    expect(JSON.stringify(requests[0]!["messages"])).toContain("open_record");
    expect(JSON.stringify(requests[1]!["messages"])).toContain("u003cb");
    expect(JSON.stringify(log)).not.toContain("Row");
  });

  it("stops before using a result that could not be logged, and still records the cost", async () => {
    const { handleAssistant } = await import("./assistant.server");
    logFails = true;
    scripted = [msg([{ type: "tool_use", id: "x", name: "get_my_access", input: {} }], "tool_use"), msg([{ type: "text", text: "never" }], "end_turn")];
    const res = await handleAssistant(req({ op: "turn", organizationId: ORG, portal: "staff", message: "What can I see?" }));
    expect(res.status).toBe(400); expect(requests).toHaveLength(1);
    expect(calls.some((c) => c.fn === "server:settle_usage")).toBe(true);
  });

  it.each([["minute", 429], ["day", 429], ["budget", 429], ["off", 403]])("blocked by %s: no model call", async (why, status) => {
    const { handleAssistant } = await import("./assistant.server");
    blocked = why;
    const res = await handleAssistant(req({ op: "turn", organizationId: ORG, portal: "staff", message: "hi" }));
    expect(res.status).toBe(status); expect(requests).toHaveLength(0);
  });

  it("retries once with more room when cut off before answering, and never runs a cut-off tool call", async () => {
    const { handleAssistant } = await import("./assistant.server");
    model = "claude-haiku-5-5";
    scripted = [msg([{ type: "tool_use", id: "x", name: "list_jobs", input: {} }], "max_tokens"), msg([{ type: "text", text: "Done." }], "end_turn")];
    const res = await handleAssistant(req({ op: "turn", organizationId: ORG, portal: "staff", message: "hi" }));
    expect((await res.json() as { reply: string }).reply).toBe("Done.");
    expect(requests.map((r) => r["max_tokens"])).toEqual([500, 1500]);
    expect(requests[0]!["thinking"]).toEqual({ type: "disabled" }); expect(requests[0]!["fallbacks"]).toBeUndefined();
    expect(calls.some((c) => c.fn === "list_jobs")).toBe(false);
  });

  it("sends only the recent part of a long conversation", async () => {
    const { handleAssistant } = await import("./assistant.server");
    earlier = Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: [{ type: "text", text: `m${i}` }] }));
    scripted = [msg([{ type: "text", text: "ok" }], "end_turn")];
    await handleAssistant(req({ op: "turn", organizationId: ORG, portal: "staff", message: "next" }));
    expect(requests[0]!["messages"]).toHaveLength(13);
  });

  it("explains a missing signing secret", async () => {
    delete process.env["ASSISTANT_SIGNING_SECRET"];
    const { handleAssistant } = await import("./assistant.server");
    const res = await handleAssistant(req({ op: "turn", organizationId: ORG, portal: "staff", message: "hi" }));
    expect(res.status).toBe(503); expect(requests).toHaveLength(0);
  });

  it("client portal: change tools are not offered and a forged call is refused", async () => {
    const { handleAssistant } = await import("./assistant.server");
    scripted = [
      msg([{ type: "tool_use", id: "tu3", name: "record_payment", input: {} }], "tool_use"),
      msg([{ type: "text", text: "I can't change anything here." }], "end_turn"),
    ];
    const res = await handleAssistant(req({ op: "turn", organizationId: CLIENT_ORG, portal: "client", conversationId: "22222222-2222-4222-8222-222222222222", message: "Mark our invoice paid" }));
    expect(res.status).toBe(200);
    const offered = (requests[0]!["tools"] as { name: string }[]).map((t) => t.name);
    expect(offered).not.toContain("record_payment");
    expect(offered).toContain("my_quotes_and_invoices");
    expect(calls.some((c) => c.fn === "server:propose_action" || c.fn === "record_payment")).toBe(false);
    expect(log[0]).toMatchObject({ tool: "record_payment", outcome: "refused" });
  });

  it("explains the missing API key instead of failing", async () => {
    delete process.env["ANTHROPIC_API_KEY"];
    const { handleAssistant } = await import("./assistant.server");
    const res = await handleAssistant(req({ op: "turn", organizationId: ORG, portal: "staff", message: "hi" }));
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toContain("ANTHROPIC_API_KEY");
  });
});
