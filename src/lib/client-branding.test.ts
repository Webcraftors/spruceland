import { describe, expect, it } from "vitest";
import { clientBrandStyle, normalizePortalBranding, safePortalColor, safePortalLogoUrl } from "./client-branding";

describe("client portal branding", () => {
  it("accepts nested administrator configuration", () => {
    expect(normalizePortalBranding({ configuration: { portal_name: "Store team portal", logo_url: "https://cdn.example.com/logo.png", primary_color: "#13579B" } })).toEqual({
      portalName: "Store team portal", logoUrl: "https://cdn.example.com/logo.png", primaryColor: "#13579b",
    });
  });
  it("rejects executable, relative-protocol and non-HTTPS remote logos", () => {
    expect(safePortalLogoUrl("javascript:alert(1)")).toBeNull();
    expect(safePortalLogoUrl("//evil.example/logo.png")).toBeNull();
    expect(safePortalLogoUrl("http://cdn.example.com/logo.png")).toBeNull();
    expect(safePortalLogoUrl("/client-logo.png")).toBe("/client-logo.png");
    expect(safePortalLogoUrl("/\\evil.example/logo.png")).toBeNull();
    expect(safePortalLogoUrl("/\nevil.example/logo.png")).toBeNull();
  });
  it("accepts only three or six digit hex colors", () => {
    expect(safePortalColor("#aB3")).toBe("#aabb33");
    expect(safePortalColor("red")).toBeNull();
    expect(safePortalColor("#12345")).toBeNull();
  });
  it("chooses readable foreground text for the configured color", () => {
    expect(clientBrandStyle({ primaryColor: "#ffffff" })["--primary-foreground"]).toBe("#172033");
    expect(clientBrandStyle({ primaryColor: "#123456" })["--primary-foreground"]).toBe("#ffffff");
    expect(clientBrandStyle({ primaryColor: "not-a-color" })).toEqual({});
  });
});
