import { describe, expect, it } from "vitest";
import { qrMatrix, qrSvg } from "@/lib/finance/qr";

describe("ZRA QR", () => {
  it("draws a real QR code with the three finder patterns", () => {
    const m = qrMatrix("https://portal.zra.org.zm/common/link/ebm/receipt/indexEbmReceiptData?Data=1000000000000ABCDEF");
    const n = m.length;
    expect(n).toBeGreaterThanOrEqual(21);
    expect((n - 17) % 4).toBe(0);
    for (const [r, c] of [[0, 0], [0, n - 7], [n - 7, 0]] as const) {
      expect(m[r]![c]).toBe(true); expect(m[r + 6]![c + 6]).toBe(true); expect(m[r + 1]![c + 1]).toBe(false); expect(m[r + 3]![c + 3]).toBe(true);
    }
  });
  it("makes a self-contained SVG with no payload text in it", () => {
    const svg = qrSvg("<script>alert(1)</script>");
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).not.toContain("script");
  });
});
