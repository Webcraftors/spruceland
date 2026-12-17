import { describe, expect, it } from "vitest";
import { orderTotals, receiptPath } from "@/lib/live/purchasing";

describe("orderTotals", () => {
  it("rounds per line the same way save_purchase_order does", () => {
    expect(orderTotals([{ description: "Load cell", quantity: 4, unit_cost: 1250, tax_rate: 16 }, { description: "Courier", quantity: 1, unit_cost: 350 }]))
      .toEqual({ net: 5350, tax: 800, total: 6150 });
    expect(orderTotals([{ description: "x", quantity: 3, unit_cost: 0.335, tax_rate: 16 }])).toEqual({ net: 1.01, tax: 0.16, total: 1.17 });
    expect(orderTotals([])).toEqual({ net: 0, tax: 0, total: 0 });
  });
});

describe("receiptPath", () => {
  it("puts receipts under organization/user so the storage policy and submit_expense_claim accept them", () => {
    expect(receiptPath("org", "user", "Fuel Slip (1).JPG", 5)).toBe("org/user/5-fuel-slip-1-.jpg");
    expect(receiptPath("org", "user", "???", 5)).toBe("org/user/5-receipt");
  });
});
