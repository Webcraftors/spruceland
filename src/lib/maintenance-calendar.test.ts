import { describe, expect, it } from "vitest";
import { readCalendar, filterCalendar, type CalendarRpc } from "./maintenance-calendar";

describe("existing maintenance calendar integration", () => {
  it("uses only the existing read function with separate actor and owner scopes", async () => {
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    const rpc: CalendarRpc = async (name, args) => { calls.push({ name, args }); return { data: [], error: null }; };
    await readCalendar(rpc, "stgl", "yalelo");
    expect(calls).toEqual([{ name: "list_equipment_maintenance_schedule", args: { p_actor_organization_id: "stgl", p_owner_organization_id: "yalelo", p_limit: 500, p_offset: 0 } }]);
  });
  it("narrows server-authorized results to the selected client location", async () => {
    const rpc: CalendarRpc = async () => ({ data: [{ id: "a", location_id: "store-a" }, { id: "b", location_id: "store-b" }, { id: "c", location_id: null }], error: null });
    expect(await readCalendar(rpc, "yalelo", "yalelo", "store-a")).toEqual([{ id: "a", location_id: "store-a" }]);
  });
  it("does not disguise backend permission errors as an empty schedule", async () => {
    const rpc: CalendarRpc = async () => ({ data: null, error: { message: "Access denied" } });
    await expect(readCalendar(rpc, "stgl", "yalelo")).rejects.toThrow("Access denied");
  });
  it("does not call a function when the company scope is missing", async () => {
    let called = false;
    const rpc: CalendarRpc = async () => { called = true; return { data: [], error: null }; };
    await expect(readCalendar(rpc, "stgl", "")).rejects.toThrow("Choose a company");
    expect(called).toBe(false);
  });
  it("reads every page rather than silently hiding later occurrences", async () => {
    const rpc: CalendarRpc = async (_name, args) => ({ data: args["p_offset"] === 0 ? Array.from({ length: 500 }, (_, i) => ({ id: String(i) })) : [{ id: "last" }], error: null });
    const rows = await readCalendar(rpc, "stgl", "yalelo");
    expect(rows).toHaveLength(501);
    expect(rows[500]).toEqual({ id: "last" });
  });
  it("preserves persisted cancellation and lifecycle-derived status without recalculation", () => {
    const rows = [{ id: "cancelled", due_status: "cancelled", due_on: "2026-01-01" }, { id: "unavailable", due_status: "equipment_unavailable", due_on: "2026-01-01" }];
    expect(filterCalendar(rows, "", "cancelled", "")).toEqual([rows[0]]);
    expect(filterCalendar(rows, "", "equipment_unavailable", "")).toEqual([rows[1]]);
  });
  it("filters calendar plans by scheduled month and legacy plans by due_on", () => {
    const rows = [{ id: "calendar", scheduled_month: "2026-12-01", due_on: "2027-01-02" }, { id: "legacy", due_on: "2026-12-05" }, { id: "other", due_on: "2027-01-01" }];
    expect(filterCalendar(rows, "", "", "2026-12").map(row => row["id"])).toEqual(["calendar", "legacy"]);
  });
});

describe("occurrenceIdOf", () => {
  it("prefers occurrence_id, falls back to id", async () => {
    const { occurrenceIdOf } = await import("@/lib/maintenance-calendar");
    expect(occurrenceIdOf({ occurrence_id: "o1", id: "x" })).toBe("o1");
    expect(occurrenceIdOf({ id: "x" })).toBe("x");
    expect(occurrenceIdOf({})).toBe("");
  });
});
