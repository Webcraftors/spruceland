import { beforeEach, describe, expect, it, vi } from "vitest";

const ID = "11111111-1111-1111-1111-111111111111";
const calls: string[] = [];
const sent: { to: string[]; key: string }[] = [];
let fresh: { data: unknown; error: { code?: string; message: string } | null };
let recorded: { data: unknown; error: { code?: string; message: string } | null };

vi.mock("@/server/user-client.server", () => ({
  NO_STORE: { "Cache-Control": "no-store" },
  userClientFromRequest: async (r: Request) => ({ body: await r.text(), client: { rpc: async (fn: string) => { calls.push(fn); return fn === "record_document_email" ? recorded : fresh; } } }),
}));
vi.mock("@/lib/notify/providers.server", () => ({ sendResendEmail: async (to: string[], _s: string, _h: string, key: string) => { sent.push({ to, key }); return "id"; } }));

const { handleFinanceSend } = await import("@/server/finance-send.server");
const send = (extra: Record<string, unknown> = {}) => handleFinanceSend(new Request("https://app.test/api/public/finance-send", {
  method: "POST", body: JSON.stringify({ organizationId: ID, documentId: ID, to: ["a@client.test"], requestId: ID, ...extra }) }));

beforeEach(() => {
  calls.length = 0; sent.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  fresh = { data: [], error: null };
  recorded = { data: { document_type: "invoice", number: "INV-1", client_name: "Yalelo", currency: "ZMW", total: 10 }, error: null };
});

describe("handleFinanceSend", () => {
  it("takes at most 5 addresses", async () => {
    expect((await send({ to: Array.from({ length: 6 }, (_, i) => `a${i}@client.test`) })).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it("asks before using an address new to the client, and sends nothing until then", async () => {
    fresh = { data: ["new@else.test"], error: null };
    const r = await send({ to: ["new@else.test"] });
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ newAddresses: ["new@else.test"] });
    expect(sent).toHaveLength(0);
    expect((await send({ to: ["new@else.test"], confirmNewAddresses: true })).status).toBe(200);
    expect(sent).toHaveLength(1);
  });

  it("confirms every address while the database can't say which are new", async () => {
    fresh = { data: null, error: { code: "PGRST202", message: "no function" } };
    expect((await send()).status).toBe(409);
  });

  it("gives a retry of the same send the same key, and a new send another", async () => {
    await send({ to: ["a@client.test", "b@client.test"] });
    await send({ to: ["B@client.test", "a@client.test"] });
    await send({ to: ["a@client.test", "b@client.test"], requestId: "22222222-2222-2222-2222-222222222222" });
    expect(sent[0]!.key).toBe(sent[1]!.key);
    expect(sent[2]!.key).not.toBe(sent[0]!.key);
  });

  it("hides database wording and passes on our own refusals", async () => {
    recorded = { data: null, error: { code: "42P01", message: 'relation "public.sales_documents" does not exist' } };
    expect(JSON.stringify(await (await send()).json())).not.toContain("sales_documents");
    recorded = { data: null, error: { code: "PT429", message: "You have reached today's limit" } };
    expect((await send()).status).toBe(429);
    expect(sent).toHaveLength(0);
  });
});
