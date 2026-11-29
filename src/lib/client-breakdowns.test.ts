import { describe, it, expect, vi } from "vitest";
vi.mock("@/lib/client-auth", () => ({ clientAuth: {} }));
import { toDbPriority } from "@/lib/client-breakdowns";
describe("toDbPriority", () => {
  it("maps portal priorities to stored priorities", () => {
    expect(toDbPriority("Critical")).toBe("critical");
    expect(toDbPriority("Normal")).toBe("normal");
    expect(toDbPriority("whatever")).toBe("normal");
  });
});
