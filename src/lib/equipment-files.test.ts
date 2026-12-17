import { describe, expect, it } from "vitest";
import { equipmentFilePath, equipmentFileProblem, guessDocumentType, safeFileName } from "@/lib/equipment-files";

const ORG = "00000000-0000-0000-0000-00000000c001", EQ = "11111111-1111-4111-8111-111111111111";
describe("equipment files", () => {
  it("builds the path the database checks: org/equipment/file", () => {
    const p = equipmentFilePath(ORG, EQ, "ZMA cert (2026).pdf", 1700000000000);
    expect(p).toBe(`${ORG}/${EQ}/1700000000000-ZMA-cert-2026.pdf`);
    expect(p.split("/")).toHaveLength(3);
    expect(() => equipmentFilePath("x", EQ, "a.pdf")).toThrow();
  });
  it("strips path tricks from names", () => {
    expect(safeFileName("../../etc/passwd")).toBe("etcpasswd");
    expect(safeFileName("///")).toBe("file");
  });
  it("checks size and type", () => {
    expect(equipmentFileProblem({ name: "a.jpg", size: 10, type: "image/jpeg" })).toBeNull();
    expect(equipmentFileProblem({ name: "a.exe", size: 10, type: "application/x-msdownload" })).toMatch(/Upload a photo/);
    expect(equipmentFileProblem({ name: "a.pdf", size: 30 * 1024 * 1024, type: "application/pdf" })).toMatch(/20 MB/);
  });
  it("guesses a sensible document type", () => {
    expect(guessDocumentType({ type: "image/png", name: "x.png" })).toBe("photo");
    expect(guessDocumentType({ type: "application/pdf", name: "ZMA-certificate.pdf" })).toBe("certificate");
    expect(guessDocumentType({ type: "application/pdf", name: "notes.pdf" })).toBe("other");
  });
});
