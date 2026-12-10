import { describe, expect, it } from "vitest";
import { normalizeClientSlug, organizationsForEntrance } from "./client-entrance";
import type { PortalOrganization } from "./portal-access";

const org = (slug: string): PortalOrganization => ({ id: slug, name: slug, slug, can_invite: false, locations: [], applications: [] });

describe("dedicated client entrance", () => {
  it("offers only the company named in the address", () => {
    expect(organizationsForEntrance([org("yalelo"), org("pick-n-pay")], "pick-n-pay").map(o => o.slug)).toEqual(["pick-n-pay"]);
  });
  it("offers nothing when the account does not belong to that company", () => {
    expect(organizationsForEntrance([org("yalelo")], "pick-n-pay")).toEqual([]);
  });
  it("keeps every assigned company on the shared address", () => {
    expect(organizationsForEntrance([org("yalelo"), org("pick-n-pay")], null)).toHaveLength(2);
  });
  it("rejects reserved and malformed addresses", () => {
    expect(normalizeClientSlug("Pick-N-Pay")).toBe("pick-n-pay");
    expect(normalizeClientSlug("app")).toBeNull();
    expect(normalizeClientSlug("stgl")).toBeNull();
    expect(normalizeClientSlug("../x")).toBeNull();
    expect(normalizeClientSlug("")).toBeNull();
  });
});
