import { describe, expect, it } from "vitest";
import { handleMailAiNow, runMailAi, type MailAiDeps } from "./mail-ai.server";

const T = "11111111-1111-4111-8111-111111111111";
const O = "22222222-2222-4222-8222-222222222222";
const settings = { enabled: true, sort: true, cleanup: true, summaries: true, linking: true, auto_labels: true, include_private: false, model: "claude-opus-5-5", effort: "low", max_messages: 20 };

function rpcWith(queue: unknown, record: { error: { message: string } | null } = { error: null }) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const rpc: MailAiDeps["rpc"] = async (fn, args) => {
    calls.push({ fn, args });
    if (fn === "mail_ai_queue") return { data: queue, error: null };
    if (fn === "mail_ai_record") return { data: null, error: record.error };
    return { data: null, error: null };
  };
  return { rpc, calls };
}
const result = { category: "breakdown", urgency: "high", summary: "Kafue weighbridge reads heavy.", flags: [], links: [], merge_with: null, merge_reason: null };

describe("email AI pass (model injected, no network)", () => {
  it("records the model's answer with usage", async () => {
    const { rpc, calls } = rpcWith({ settings, reason: null, items: [{ thread: { id: T }, messages: [] }] });
    const out = await runMailAi({}, { rpc, ask: async (model) => ({ result: result as never, model, input_tokens: 100, output_tokens: 20 }) });
    expect(out).toEqual({ processed: 1, failed: 0, skipped: null });
    const rec = calls.find((c) => c.fn === "mail_ai_record")!;
    expect(rec.args).toMatchObject({ p_thread_id: T, p_result: result, p_run: { model: "claude-opus-5-5", input_tokens: 100, output_tokens: 20 } });
  });

  it("marks refusals and errors as failed for that conversation only", async () => {
    const { rpc, calls } = rpcWith({ settings, reason: null, items: [{ thread: { id: T } }, { thread: { id: O } }] });
    let n = 0;
    const out = await runMailAi({}, { rpc, ask: async (model) => (n++ === 0 ? { result: null, refused: true, model, input_tokens: 5, output_tokens: 0 } : { result: result as never, model, input_tokens: 1, output_tokens: 1 }) });
    expect(out).toEqual({ processed: 1, failed: 1, skipped: null });
    expect(calls.find((c) => c.fn === "mail_ai_fail")!.args).toMatchObject({ p_thread_id: T, p_error: "The AI declined this conversation" });
  });

  it("does nothing when switched off, over the limit, or without a key", async () => {
    expect((await runMailAi({}, { rpc: rpcWith({ settings, reason: "off", items: [] }).rpc, ask: async () => { throw new Error("no"); } })).skipped).toBe("off");
    expect((await runMailAi({}, { rpc: rpcWith({ settings, reason: "limit", items: [] }).rpc, ask: async () => { throw new Error("no"); } })).skipped).toBe("limit");
    const prev = process.env["ANTHROPIC_API_KEY"]; delete process.env["ANTHROPIC_API_KEY"];
    expect((await runMailAi({}, { rpc: rpcWith({}).rpc })).skipped).toMatch(/ANTHROPIC_API_KEY/);
    if (prev) process.env["ANTHROPIC_API_KEY"] = prev;
  });
});

describe("Summarise now", () => {
  const req = (body: unknown) => new Request("https://app.example/api/public/mail-ai", { method: "POST", body: JSON.stringify(body) });

  it("refuses people who can't read the conversation before any AI call", async () => {
    let asked = false;
    const res = await handleMailAiNow(req({ organizationId: O, threadId: T }), {
      userRpc: async () => ({ data: null, error: { message: "Mail access denied" } }),
      deps: { rpc: rpcWith({}).rpc, ask: async () => { asked = true; return { result: null, model: "x", input_tokens: 0, output_tokens: 0 }; } },
    });
    expect(res.status).toBe(403);
    expect(asked).toBe(false);
  });

  it("rejects bad input and explains when AI is off", async () => {
    expect((await handleMailAiNow(req({ threadId: "x" }), { userRpc: async () => ({ data: null, error: null }) })).status).toBe(400);
    const off = await handleMailAiNow(req({ organizationId: O, threadId: T }), { userRpc: async () => ({ data: null, error: null }), deps: { rpc: rpcWith({ settings, reason: "off", items: [] }).rpc, ask: async () => { throw new Error("no"); } } });
    expect(off.status).toBe(409);
  });

  it("runs the pass for that one conversation", async () => {
    const { rpc, calls } = rpcWith({ settings, reason: null, items: [{ thread: { id: T } }] });
    const res = await handleMailAiNow(req({ organizationId: O, threadId: T }), { userRpc: async () => ({ data: null, error: null }), deps: { rpc, ask: async (m) => ({ result: result as never, model: m, input_tokens: 1, output_tokens: 1 }) } });
    expect(res.status).toBe(200);
    expect(calls[0]).toEqual({ fn: "mail_ai_queue", args: { p_limit: 1, p_thread_id: T } });
  });
});
