import { describe, expect, it } from "vitest";
import { digitalSignatureError } from "@/lib/job-completion";

const signature = `data:image/png;base64,${"A".repeat(200)}`;

describe("digital job-card completion", () => {
  it("requires the client representative name", () => {
    expect(digitalSignatureError("digital", "", signature)).toMatch(/representative name/);
  });
  it("requires a real drawn PNG payload", () => {
    expect(digitalSignatureError("digital", "Mary Banda", "")).toMatch(/draw/);
    expect(digitalSignatureError("digital", "Mary Banda", signature)).toBeNull();
  });
  it("does not require a digital signature for paper or no-signature methods", () => {
    expect(digitalSignatureError("physical", "", "")).toBeNull();
    expect(digitalSignatureError("none", "", "")).toBeNull();
  });
});
