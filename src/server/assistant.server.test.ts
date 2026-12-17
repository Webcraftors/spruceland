import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The assistant's server loop against a scripted model and an in-memory stand-in for the database
 * functions (mocked network: no Anthropic call, no Supabase call). Checks the safety rules: reads run,
 * changes only become proposals, a proposal runs only after confirmation, clients cannot change data.
 */

const ORG = "00000000-0000-0000-0000-00000000a001";
const CLIENT_ORG = "00000000-0000-0000-0000-00000000c001";
const calls: { fn: string; args: Record<string, unknown> }[] = [];
let scripted: unknown[] = [];
let requests: Record<string, unknown>[] = [];
const store = { actions: new Map<string, Record<string, unknown>>(), messages: [] as unknown[] };

vi.mock("@/server/user-client.server", () => ({
  NO_STORE: {},
  userClientFromRequest: async (request: Request) => ({
    userId: "u1", body: await request.text(),
    client: { rpc: async (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); return { data: fakeDb(fn, args), error: null }; } },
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
    case "assistant_turn_context": return { enabled: true, writes_enabled: true, model: "claude-opus-5-5", effort: "medium", extra_instructions: null, monthly_token_limit: 1000000, month_usage: 0, organization: { id: args["p_organization_id"], name: "STGL", type: "stgl" }, user: { id: "u1", full_name: "Ann" } };
    case "assistant_start_conversation": return { id: "11111111-1111-4111-8111-111111111111" };
    case "assistant_get_conversation": return { portal: args["p_conversation_id"] === "22222222-2222-4222-8222-222222222222" ? "client" : "staff", organization_id: args["p_conversation_id"] === "22222222-2222-4222-8222-222222222222" ? CLIENT_ORG : ORG, messages: [] };
    case "assistant_append_messages": store.messages.push(...(args["p_messages"] as unknown[])); return 1;
    case "assistant_propose_action": { const a = { id: "33333333-3333-4333-8333-333333333333", tool_name: args["p_tool_name"], input: args["p_input"], summary: args["p_summary"], status: "pending", conversation_id: args["p_conversation_id"], organization_id: ORG }; store.actions.set(a.id, a); return a; }
    case "assistant_decide_action": { const a = store.actions.get(args["p_action_id"] as string)!; a["status"] = args["p_decision"] === "confirm" ? "confirmed" : "rejected"; return a; }
    case "assistant_finish_action": { const a = store.actions.get(args["p_action_id"] as string)!; a["status"] = args["p_ok"] ? "executed" : "failed"; return a; }
    case "list_sales_documents": return [{ id: "d1", number: "INV-2026-0001", total: 232 }];
    case "save_sales_document": return { id: "d2", number: null, status: "draft", total: 116 };
    default: return null;
  }
}

const msg = (content: unknown[], stop_reason: string) => ({ content, stop_reason, model: "claude-opus-5-5", usage: { input_tokens: 10, output_tokens: 5 } });
const req = (body: Record<string, unknown>) => new Request("https://app.test/api/public/assistant", { method: "POST", body: JSON.stringify(body), headers: { Authorization: "Bearer t" } });

beforeEach(() => { calls.length = 0; scripted = []; requests = []; store.actions.clear(); store.messages.length = 0; process.env["ANTHROPIC_API_KEY"] = "test-key"; });

describe("assistant server loop (mocked network)", () => {
  it("runs a read tool and returns the answer", async () => {
    const { handleAssistant } = await import("./assistant.server");
    scripted = [
      msg([{ type: "tool_use", id: "tu1", name: "list_sales_documents", input: { type: "invoice", status: "overdue" } }], "tool_use"),
      msg([{ type: "text", text: "One invoice is overdue: INV-2026-0001." }], "end_turn"),
    ];
    const res = await handleAssistant(req({ op: "turn", organizationId: ORG, portal: "staff", message: "Which invoices are overdue?", page: { path: "/financials", title: "Financials", text: "Invoices" } }));
    const body = await res.json() as { reply: string; actions: unknown[] };
    expect(res.status).toBe(200);
    expect(body.reply).toContain("INV-2026-0001");
    expect(calls.find((c) => c.fn === "list_sales_documents")!.args["p_status"]).toBe("overdue");
    expect(requests[0]!["model"]).toBe("claude-opus-5-5");
    expect(requests[0]!["output_config"]).toEqual({ effort: "medium" });
    expect(requests[0]!["fallbacks"]).toBe("default");
    expect(store.messages).toHaveLength(4); // user, assistant(tool_use), user(tool_result), assistant(text)
  });

  it("turns a change into a proposal and runs it only after confirmation", async () => {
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
  });

  it("a declined proposal never runs", async () => {
    const { handleAssistant } = await import("./assistant.server");
    store.actions.set("44444444-4444-4444-8444-444444444444", { id: "44444444-4444-4444-8444-444444444444", tool_name: "record_payment", input: {}, summary: "Record a payment", status: "pending", conversation_id: "c", organization_id: ORG });
    const res = await handleAssistant(req({ op: "decide", organizationId: ORG, portal: "staff", actionId: "44444444-4444-4444-8444-444444444444", decision: "reject" }));
    expect((await res.json() as { action: { status: string } }).action.status).toBe("rejected");
    expect(calls.some((c) => c.fn === "record_payment")).toBe(false);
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
    expect(calls.some((c) => c.fn === "assistant_propose_action" || c.fn === "record_payment")).toBe(false);
    const toolResult = (store.messages[2] as { content: { is_error?: boolean; content: string }[] }).content[0]!;
    expect(toolResult.is_error).toBe(true);
  });

  it("explains the missing API key instead of failing", async () => {
    delete process.env["ANTHROPIC_API_KEY"];
    const { handleAssistant } = await import("./assistant.server");
    const res = await handleAssistant(req({ op: "turn", organizationId: ORG, portal: "staff", message: "hi" }));
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toContain("ANTHROPIC_API_KEY");
  });
});
