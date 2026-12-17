import { beforeEach, describe, expect, it } from "vitest";
import { runScheduledSageSync } from "@/server/sage-cron.server";

/** Scheduled sync against a stand-in database and Sage (mocked network). */
const calls: { fn: string; args: Record<string, unknown> }[] = [];
let pending: Record<string, unknown>[];
const settings = { company_id: "1", tax_type_map: { VAT: "1" }, line_selection_id: "77", bank_account_id: "5", sync: { payments_in: "pull" }, auto_sync: "hourly" };
const rpc = async (fn: string, args: Record<string, unknown>) => {
  calls.push({ fn, args });
  switch (fn) {
    case "cron_due_integration_connections": return { data: [{ id: "c1", organization_id: "o", settings, last_pull_at: null }, { id: "c2", organization_id: "o2", settings: { ...settings, company_id: undefined }, last_pull_at: null }], error: null };
    case "cron_integration_pending": { const items = args["p_limit"] === 1 ? [] : pending.splice(0); return { data: items, error: null }; }
    case "cron_integration_pulled_receipt": return { data: { status: "created" }, error: null };
    default: return { data: {}, error: null };
  }
};
const sageFetch = (async (url: string) => new Response(JSON.stringify(url.includes("CustomerReceipt/Get") ? { Results: [{ ID: 9, CustomerId: 901, Date: "2026-12-16", Total: 10 }] } : { ID: 900 }), { status: 200 })) as unknown as typeof fetch;

beforeEach(() => {
  calls.length = 0;
  process.env["SAGE_ZA_API_KEY"] = "k"; process.env["SAGE_ZA_USERNAME"] = "u"; process.env["SAGE_ZA_PASSWORD"] = "p";
  pending = [{ entity_type: "customer", local_id: "00000000-0000-0000-0000-00000000c001", payload: { name: "Yalelo" } }];
});

describe("runScheduledSageSync", () => {
  it("pushes and pulls each due connection; one bad connection doesn't stop the others", async () => {
    const r = await runScheduledSageSync(rpc, sageFetch);
    expect(r.summary[0]).toMatchObject({ id: "c1", ok: true, sent: 1, failed: 0, pulled: { created: 1 } });
    expect(r.summary[1]).toMatchObject({ id: "c2", ok: false });
    expect(r.summary[1]!.error).toMatch(/company id/);
    const finishes = calls.filter((c) => c.fn === "cron_integration_finish").map((c) => [c.args["p_connection_id"], c.args["p_ok"]]);
    expect(finishes).toEqual([["c1", true], ["c2", false]]);
    expect(calls.find((c) => c.fn === "cron_integration_record_result")!.args).toMatchObject({ p_ok: true, p_external_id: "900" });
  });
  it("without the Sage secrets, records the failure and calls nothing else", async () => {
    delete process.env["SAGE_ZA_PASSWORD"];
    const r = await runScheduledSageSync(rpc, sageFetch);
    expect(r.summary.every((s) => !s.ok)).toBe(true);
    expect(calls.some((c) => c.fn === "cron_integration_pending")).toBe(false);
  });
});
