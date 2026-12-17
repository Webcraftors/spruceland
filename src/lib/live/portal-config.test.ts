import { describe, expect, it } from "vitest";
import { activationKey, changedConfig, configObject, editableFields } from "@/lib/live/portal-config";

describe("portal configuration (shape-driven)", () => {
  const raw = { organization_id: "o", configuration: { portal_name: "Acme Stores", primary_color: "#0a7", portal_active: false, max_users: 20, slug: "acme", updated_at: "x" } };
  it("finds the configuration object and the activation switch by shape", () => {
    const c = configObject(raw)!;
    expect(c["portal_name"]).toBe("Acme Stores");
    expect(activationKey(c)).toBe("portal_active");
    expect(activationKey({ name: "x" })).toBeNull();
  });
  it("offers only plain fields, never ids, timestamps or the slug", () => {
    expect(editableFields(configObject(raw)).map((f) => f.key)).toEqual(["portal_name", "primary_color", "portal_active", "max_users"]);
  });
  it("sends back only keys the database gave, keeping types", () => {
    const c = configObject(raw)!;
    const out = changedConfig(c, { portal_active: true, max_users: "25", invented_key: "x", portal_name: "" });
    expect(out).toEqual({ ...c, portal_active: true, max_users: 25, portal_name: null });
    expect("invented_key" in out).toBe(false);
  });
});
