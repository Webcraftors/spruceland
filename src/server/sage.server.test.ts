import { beforeEach, describe, expect, it, vi } from "vitest";

/** Sage sync routes against a stand-in database and a stand-in Sage (mocked network). */
const ORG = "00000000-0000-0000-0000-00000000a001";
const CONN = "44444444-4444-4444-8444-444444444444";
const calls: { fn: string; args: Record<string, unknown> }[] = [];
let connection: Record<string, unknown>;
let pending: Record<string, unknown>[];

vi.mock("@/server/user-client.server", () => ({
  NO_STORE: {},
  userClientFromRequest: async (request: Request) => ({
    userId: "u1", body: await request.text(),
    client: { rpc: async (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); return { data: db(fn, args), error: null }; } },
  }),
}));

function db(fn: string, args: Record<string, unknown>): unknown {
  switch (fn) {
    case "list_integration_connections": return [connection];
    case "integration_pending": { const items = (args["p_limit"] === 1 ? pending.slice(0, 0) : pending); return { items }; }
    case "integration_record_result": return { ok: args["p_ok"] };
    case "integration_record_pulled_receipt": return { status: args["p_external_id"] === "R-old" ? "duplicate" : "created" };
    case "integration_log_test": return { ok: args["p_ok"] };
    case "integration_purchasing_pending": return args["p_limit"] === 1 ? [] : [{ entity_type: "supplier", local_id: "00000000-0000-0000-0000-0000000000d1", payload: { name: "Avery Parts" } }];
    case "integration_purchasing_result": return { ok: args["p_ok"] };
    case "integration_store_sage_records": return { seen: (args["p_rows"] as unknown[]).length, new: 0 };
    default: return null;
  }
}

const sageCalls: { url: string; init: RequestInit }[] = [];
let sageReply: (url: string) => { status: number; body: unknown };
const fakeFetch = (async (url: string, init: RequestInit) => {
  sageCalls.push({ url, init });
  const r = sageReply(url);
  return new Response(JSON.stringify(r.body), { status: r.status });
}) as unknown as typeof fetch;

const post = (body: unknown) => new Request("https://app.test/api/public/sage", { method: "POST", body: JSON.stringify(body) });

beforeEach(() => {
  calls.length = 0; sageCalls.length = 0;
  process.env["SAGE_ZA_API_KEY"] = "key"; process.env["SAGE_ZA_USERNAME"] = "u@stgl.zm"; process.env["SAGE_ZA_PASSWORD"] = "pw";
  connection = { id: CONN, provider: "sage_business_cloud", status: "active", last_pull_at: null,
    settings: { company_id: "12345", tax_type_map: { VAT: "1" }, line_selection_id: "77", bank_account_id: "5", start_date: "2026-01-01", sync: { payments_in: "pull" } } };
  pending = [
    { entity_type: "customer", local_id: "00000000-0000-0000-0000-00000000c001", payload: { name: "Yalelo" } },
    { entity_type: "invoice", local_id: "55555555-5555-4555-8555-555555555555", payload: { number: "INV-1", issue_date: "2026-12-17", currency: "ZMW", customer_external_id: "901", lines: [{ description: "x", quantity: 1, unit_price: 10, tax_code: "ZERO", tax_rate: 16 }] } },
  ];
});

describe("handleSage", () => {
  it("pushes in order, records the Sage id, and records a mapping failure without calling Sage", async () => {
    const { handleSage } = await import("@/server/sage.server");
    sageReply = () => ({ status: 200, body: { ID: 901 } });
    const res = await handleSage(post({ op: "push", organizationId: ORG, connectionId: CONN }), fakeFetch);
    const body = await res.json() as { results: { ok: boolean; message: string }[] };
    expect(res.status).toBe(200);
    expect(sageCalls).toHaveLength(1); // invoice refused locally: tax code ZERO has no Sage tax type
    expect(sageCalls[0]!.url).toContain("/api/2.0.0/Customer/Save?apikey=key&companyid=12345");
    expect(new Headers(sageCalls[0]!.init.headers).get("Authorization")).toMatch(/^Basic /);
    const recorded = calls.filter((c) => c.fn === "integration_record_result").map((c) => [c.args["p_entity_type"], c.args["p_ok"], c.args["p_external_id"]]);
    expect(recorded).toEqual([["customer", true, "901"], ["invoice", false, null]]);
    expect(body.results[1]!.message).toMatch(/^Not sent: Tax code ZERO/);
  });

  it("sends suppliers and lands Sage suppliers and supplier invoices (money out)", async () => {
    const { handleSage } = await import("@/server/sage.server");
    sageReply = (url) => ({ status: 200, body: url.includes("Supplier/Save") ? { ID: 501 } : url.includes("SupplierInvoice/Get") ? { Results: [{ ID: 9001, SupplierId: 501, Total: 10 }] } : { Results: [{ ID: 501, Name: "Avery", Balance: 10 }] } });
    const push = await (await handleSage(post({ op: "purchases_push", organizationId: ORG, connectionId: CONN }), fakeFetch)).json() as { results: { ok: boolean }[] };
    expect(push.results).toEqual([expect.objectContaining({ entity_type: "supplier", ok: true, external_id: "501" })]);
    expect(sageCalls[0]!.url).toContain("/Supplier/Save?");
    const pull = await (await handleSage(post({ op: "purchases_pull", organizationId: ORG, connectionId: CONN }), fakeFetch)).json() as { pulled: Record<string, { seen: number }> };
    expect(pull.pulled).toMatchObject({ supplier: { seen: 1 }, supplier_invoice: { seen: 1 } });
    expect(calls.filter((c) => c.fn === "integration_store_sage_records").map((c) => c.args["p_entity_type"])).toEqual(["supplier", "supplier_invoice"]);
    connection = { ...connection, settings: { ...(connection["settings"] as object), purchasing: { pull: "off" } } };
    expect((await handleSage(post({ op: "purchases_pull", organizationId: ORG, connectionId: CONN }), fakeFetch)).status).toBe(400);
  });

  it("records Sage's own rejection message", async () => {
    const { handleSage } = await import("@/server/sage.server");
    pending = pending.slice(0, 1);
    sageReply = () => ({ status: 400, body: { Message: "The request is invalid.", ModelState: { Name: ["Name already exists"] } } });
    await handleSage(post({ op: "push", organizationId: ORG, connectionId: CONN }), fakeFetch);
    const rec = calls.find((c) => c.fn === "integration_record_result")!;
    expect(rec.args["p_ok"]).toBe(false);
    expect(rec.args["p_message"]).toBe("Sage 400: The request is invalid.; Name already exists");
  });

  it("pulls receipts newest first and stops at older ones", async () => {
    const { handleSage } = await import("@/server/sage.server");
    sageReply = () => ({ status: 200, body: { Results: [
      { ID: "R-new", CustomerId: 901, Date: "2026-12-15T00:00:00", Total: 100 },
      { ID: "R-old", CustomerId: 901, Date: "2026-02-01T00:00:00", Total: 50 },
      { ID: "R-ancient", CustomerId: 901, Date: "2025-06-01T00:00:00", Total: 50 },
    ] } });
    const res = await handleSage(post({ op: "pull", organizationId: ORG, connectionId: CONN }), fakeFetch);
    expect(await res.json()).toEqual({ counts: { created: 1, duplicate: 1, unmapped_customer: 0, before_start_date: 0, skipped: 0 } });
    expect(sageCalls[0]!.url).toContain("CustomerReceipt/Get");
    expect(calls.filter((c) => c.fn === "integration_record_pulled_receipt")).toHaveLength(2);
  });

  it("does nothing without the server secrets, and refuses paused or Pastel connections", async () => {
    const { handleSage } = await import("@/server/sage.server");
    delete process.env["SAGE_ZA_PASSWORD"];
    const res = await handleSage(post({ op: "push", organizationId: ORG, connectionId: CONN }), fakeFetch);
    expect(res.status).toBe(503);
    expect(sageCalls).toHaveLength(0);
    process.env["SAGE_ZA_PASSWORD"] = "pw";
    connection["status"] = "paused";
    expect((await handleSage(post({ op: "push", organizationId: ORG, connectionId: CONN }), fakeFetch)).status).toBe(400);
    connection["status"] = "active"; connection["provider"] = "sage_50_pastel";
    expect((await handleSage(post({ op: "push", organizationId: ORG, connectionId: CONN }), fakeFetch)).status).toBe(400);
    expect(sageCalls).toHaveLength(0);
  });

  it("test sign-in logs the outcome", async () => {
    const { handleSage } = await import("@/server/sage.server");
    sageReply = () => ({ status: 200, body: { Results: [{ ID: 12345, Name: "STGL Ltd" }] } });
    const r = await (await handleSage(post({ op: "test", organizationId: ORG, connectionId: CONN }), fakeFetch)).json() as { ok: boolean; message: string };
    expect(r).toMatchObject({ ok: true, message: "Signed in to Sage. Company: STGL Ltd" });
    expect(calls.find((c) => c.fn === "integration_log_test")!.args["p_ok"]).toBe(true);
  });
});

describe("handleSageAgent", () => {
  const token = "stgl_sage_" + "a".repeat(64);
  const agentPost = (body: unknown, auth = `Bearer ${token}`) => new Request("https://app.test/api/public/sage-agent", { method: "POST", headers: { Authorization: auth }, body: JSON.stringify(body) });

  it("needs a well-formed token and passes it to the database, which resolves the connection", async () => {
    const { handleSageAgent } = await import("@/server/sage-agent.server");
    const seen: { fn: string; args: Record<string, unknown> }[] = [];
    const rpc = async (fn: string, args: Record<string, unknown>) => { seen.push({ fn, args }); return { data: { items: [] }, error: null }; };
    expect((await handleSageAgent(agentPost({ op: "pending" }, "Bearer nope"), rpc)).status).toBe(401);
    expect((await handleSageAgent(agentPost({ op: "pending" }), rpc)).status).toBe(200);
    expect(seen[0]).toEqual({ fn: "use_address_limit", args: { p_action: "sage_agent", p_address: "unknown" } });
    expect(seen[1]).toEqual({ fn: "agent_integration_pending", args: { p_token: token, p_limit: 50 } });
    await handleSageAgent(agentPost({ op: "receipt", externalId: "P-1", customerExternalId: "CUST01", date: "2026-12-17", amount: 20 }), rpc);
    expect(seen.at(-1)!.fn).toBe("agent_integration_pulled_receipt");
    expect((await handleSageAgent(agentPost({ op: "receipt", externalId: "P-1", customerExternalId: "C", date: "17/12/2026", amount: 20 }), rpc)).status).toBe(400);
  });

  it("turns an unknown or switched-off token into 403", async () => {
    const { handleSageAgent } = await import("@/server/sage-agent.server");
    const rpc = async () => ({ data: null, error: { message: "Agent token not recognised" } });
    expect((await handleSageAgent(agentPost({ op: "pending" }), rpc)).status).toBe(403);
  });
});
