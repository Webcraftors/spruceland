import { describe, expect, it } from "vitest";
import { transferDestinations, transferProblem } from "./equipment-transfer";
import { entranceAllowsSignup } from "./client-entrance";

const locations = [
  { id: "a", name: "Siavonga", status: "active" },
  { id: "b", name: "Lusaka", status: "active" },
  { id: "c", name: "Closed store", status: "inactive" },
];

describe("equipment transfer", () => {
  it("offers only open sites other than the current one", () => {
    expect(transferDestinations(locations, "a").map(l => l.id)).toEqual(["b"]);
  });
  it("rejects a move to the same site, a closed site, or without a reason", () => {
    expect(transferProblem({ destinationId: "a", reason: "Relocated", currentLocationId: "a", locations })).toMatch(/already/);
    expect(transferProblem({ destinationId: "c", reason: "Relocated", currentLocationId: "a", locations })).toMatch(/not available/);
    expect(transferProblem({ destinationId: "b", reason: "  ", currentLocationId: "a", locations })).toMatch(/reason/);
    expect(transferProblem({ destinationId: "b", reason: "Relocated", currentLocationId: "a", locations })).toBeNull();
  });
});

describe("dedicated company address", () => {
  it("is invitation-only: account creation is offered only on the shared client address", () => {
    expect(entranceAllowsSignup("yalelo")).toBe(false);
    expect(entranceAllowsSignup(null)).toBe(true);
  });
});
