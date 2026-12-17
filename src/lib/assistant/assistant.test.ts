import { describe, expect, it } from "vitest";
import { TOOLS, toolsFor, jsonSchemaOf, clip } from "./tools";
import { mergeConsecutive, pageBlock, titleFrom } from "./history";
import { toDisplay } from "./client";

describe("assistant tools", () => {
  it("client portal gets read tools only, even when writes are on", () => {
    expect(toolsFor("client", true).every((t) => t.kind === "read")).toBe(true);
    expect(toolsFor("client", true).some((t) => t.name === "my_quotes_and_invoices")).toBe(true);
    expect(toolsFor("client", true).some((t) => t.name === "list_jobs")).toBe(false);
  });
  it("staff gets write tools only when writes are enabled", () => {
    expect(toolsFor("staff", false).some((t) => t.kind === "write")).toBe(false);
    expect(toolsFor("staff", true).some((t) => t.name === "draft_sales_document")).toBe(true);
  });
  it("every tool has a valid object schema, unique name and write tools summarize", () => {
    const names = new Set<string>();
    for (const t of TOOLS) {
      expect(names.has(t.name)).toBe(false); names.add(t.name);
      expect(t.name).toMatch(/^[a-z_]{3,64}$/);
      expect(jsonSchemaOf(t)["type"]).toBe("object");
      expect(jsonSchemaOf(t)["$schema"]).toBeUndefined();
      if (t.kind === "write") expect(t.summarize).toBeTypeOf("function");
    }
  });
  it("client tools are pinned to the client's own organization", async () => {
    const calls: [string, Record<string, unknown>][] = [];
    const rpc = async (fn: string, args: Record<string, unknown>) => { calls.push([fn, args]); return []; };
    const t = TOOLS.find((x) => x.name === "list_breakdowns")!;
    await t.run(t.schema.parse({ organization_id: "00000000-0000-0000-0000-00000000dead" }), { organizationId: "00000000-0000-0000-0000-00000000c001", portal: "client", rpc });
    expect(calls[0]![1]["p_organization_id"]).toBe("00000000-0000-0000-0000-00000000c001");
  });
  it("rejects bad input before anything runs", () => {
    const t = TOOLS.find((x) => x.name === "record_payment")!;
    expect(t.schema.safeParse({ client_organization_id: "x", payment_date: "2026-12-17", amount: -1, currency: "ZMW" }).success).toBe(false);
  });
  it("clips long results", () => { expect(clip("x".repeat(50), 10)).toContain("truncated"); });
});

describe("assistant history", () => {
  it("joins consecutive same-role messages deterministically", () => {
    const m = mergeConsecutive([
      { role: "user" as const, content: [{ type: "text", text: "a" }] },
      { role: "assistant" as const, content: [{ type: "text", text: "b" }] },
      { role: "user" as const, content: [{ type: "text", text: "[The user confirmed …]" }] },
      { role: "user" as const, content: [{ type: "text", text: "next" }] },
    ]);
    expect(m).toHaveLength(3);
    expect((m[2]!.content as unknown[]).length).toBe(2);
    expect(mergeConsecutive(m)).toEqual(m);
  });
  it("escapes page attributes and trims text", () => {
    const b = pageBlock({ path: "/jobs/1", title: 'A "quoted" <title>', text: "x\n\n\n\ny" });
    expect(b).toContain('title="A &quot;quoted&quot; &lt;title&gt;"');
    expect(b).toContain("x\n\ny");
  });
  it("short titles", () => { expect(titleFrom("a ".repeat(80)).length).toBeLessThanOrEqual(60); });
  it("rebuilds the panel from stored messages without page context", () => {
    const items = toDisplay({ id: "c", title: "t", actions: [{ id: "a1", summary: "Create a draft quote", status: "pending", error: null, result: null, tool_use_id: "tu1" }], messages: [
      { id: 1, role: "user", content: [{ type: "text", text: "<current_page path=\"/\">…</current_page>" }, { type: "text", text: "Quote Yalelo" }] },
      { id: 2, role: "assistant", content: [{ type: "text", text: "Preparing" }, { type: "tool_use", id: "tu1" } as never] },
    ] });
    expect(items.map((i) => i.kind)).toEqual(["user", "assistant", "action"]);
  });
});
