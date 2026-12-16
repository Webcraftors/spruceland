import { describe, expect, it } from "vitest";
import { discoverSections, pickId } from "@/components/live/EquipmentConfiguration";
import { isMissingFunction } from "@/lib/live/org-admin";

// get_equipment_configuration returns an untyped Json document whose section key names are not
// documented in this repository. Sections are therefore matched by the shape of their rows, so a
// different key name in the live response still renders instead of silently showing nothing.
describe("discoverSections", () => {
  it("matches each reference-data list by row shape, not by key name", () => {
    const sections = discoverSections({
      equipment_categories: [{ id: "c1", category_code: "scales", display_name: "Scales" }],
      whatever_types_are_called: [{ id: "t1", type_code: "bench", category_id: "c1", display_name: "Bench scale" }],
      makers: [{ id: "m1", manufacturer_name: "Avery" }],
      the_models: [{ id: "mo1", model_name: "ZM303" }],
      grades: [{ id: "cd1", condition_code: "good", display_name: "Good" }],
      service_kinds: [{ id: "mt1", type_code: "zma", display_name: "ZMA", default_interval_unit: "month" }],
    });

    expect(sections.categories?.[0]["display_name"]).toBe("Scales");
    expect(sections.types?.[0]["type_code"]).toBe("bench");
    expect(sections.manufacturers?.[0]["manufacturer_name"]).toBe("Avery");
    expect(sections.models?.[0]["model_name"]).toBe("ZM303");
    expect(sections.conditions?.[0]["condition_code"]).toBe("good");
    expect(sections.maintenanceTypes?.[0]["display_name"]).toBe("ZMA");
  });

  it("does not confuse maintenance types with equipment types", () => {
    // Both carry type_code; only equipment types carry a category, only maintenance types an interval.
    const sections = discoverSections({
      a: [{ type_code: "zma", default_interval_value: 12 }],
      b: [{ type_code: "bench", category_id: "c1" }],
    });
    expect(sections.maintenanceTypes?.[0]["type_code"]).toBe("zma");
    expect(sections.types?.[0]["type_code"]).toBe("bench");
  });

  it("ignores empty arrays, non-arrays and a missing document", () => {
    expect(discoverSections(null)).toEqual({});
    expect(discoverSections({ categories: [], note: "text", count: 3 })).toEqual({});
  });

  it("keeps the first match when two sections share a shape", () => {
    const sections = discoverSections({
      first: [{ manufacturer_name: "Avery" }],
      second: [{ manufacturer_name: "Mettler" }],
    });
    expect(sections.manufacturers).toHaveLength(1);
    expect(sections.manufacturers?.[0]["manufacturer_name"]).toBe("Avery");
  });
});

describe("pickId", () => {
  it("prefers id, then falls back to the entity-specific id column", () => {
    expect(pickId({ id: "a", manufacturer_id: "b" })).toBe("a");
    expect(pickId({ manufacturer_id: "b" })).toBe("b");
    expect(pickId({ maintenance_type_id: "c" })).toBe("c");
  });

  it("returns null when no usable id is present", () => {
    expect(pickId({ display_name: "Scales" })).toBeNull();
    expect(pickId({ id: "" })).toBeNull();
    expect(pickId({ id: 42 })).toBeNull();
  });
});

// Migration 0010 adds list_audit_logs and list_managed_departments. Until it is applied the call
// fails with a "function not found" error, which must show a setup notice rather than a crash.
describe("isMissingFunction", () => {
  it("recognises the ways PostgREST reports an absent function", () => {
    expect(isMissingFunction(new Error("PGRST202: Could not find the function public.list_audit_logs"))).toBe(true);
    expect(isMissingFunction(new Error('function public.list_managed_departments(uuid) does not exist'))).toBe(true);
    expect(isMissingFunction(new Error("42883 undefined_function"))).toBe(true);
    expect(isMissingFunction(new Error("Searched for the function in the schema cache"))).toBe(true);
  });

  it("does not swallow ordinary failures", () => {
    expect(isMissingFunction(new Error("You don't have permission to do this."))).toBe(false);
    expect(isMissingFunction(new Error("Audit access denied"))).toBe(false);
    expect(isMissingFunction(null)).toBe(false);
  });
});
