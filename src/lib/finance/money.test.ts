import { describe, expect, it } from "vitest";
import { documentTotals, lineTotals } from "./money";

describe("lineTotals", () => {
  it("applies discount then VAT, each rounded", () => {
    expect(lineTotals({ quantity: 3, unitPrice: 333.333, discountPercent: 10, taxRate: 16 }, true)).toMatchObject({ net: 900, tax: 144, gross: 1044 });
  });
  it("ignores tax codes when not VAT registered", () => {
    expect(lineTotals({ quantity: 2, unitPrice: 100, taxRate: 16 }, false)).toMatchObject({ net: 200, tax: 0, gross: 200 });
  });
  it("clamps silly discounts", () => {
    expect(lineTotals({ quantity: 1, unitPrice: 50, discountPercent: 150 }, true).net).toBe(0);
  });
});

describe("documentTotals", () => {
  it("lines always add up to the total", () => {
    const t = documentTotals([
      { quantity: 1, unitPrice: 0.335, taxRate: 16 },
      { quantity: 1, unitPrice: 0.335, taxRate: 16 },
      { quantity: 7, unitPrice: 19.99, taxRate: 0 },
    ], true);
    const sum = t.lines.reduce((s, l) => s + l.gross, 0);
    expect(Math.round(sum * 100) / 100).toBe(t.total);
    expect(t.taxByRate.map((r) => r.rate)).toEqual([16, 0]);
  });
  it("totals with mixed rates", () => {
    const t = documentTotals([{ quantity: 1, unitPrice: 1000, taxRate: 16 }, { quantity: 2, unitPrice: 250, taxRate: 0 }], true);
    expect(t).toMatchObject({ subtotal: 1500, tax: 160, total: 1660 });
  });
});
