import { describe, expect, it } from "vitest";
import { sageRequestFor, sageIdFrom, sageErrorMessage, sageResults, receiptFrom, sageUrl, basicAuth, addressLines, SageMappingError, type SageSettings, type PendingItem } from "@/lib/integrations/sage-za";

const settings: SageSettings = { company_id: "12345", tax_type_map: { VAT: "1", default: "1" }, line_type: 1, line_selection_id: "77", bank_account_id: "5" };
const invoice: PendingItem = { entity_type: "invoice", local_id: "x", payload: {
  number: "INV-2026-01044", issue_date: "2026-12-17", due_date: "2027-01-16", currency: "ZMW", reference: "PO 9", notes: "Thanks", customer_external_id: "901",
  lines: [{ description: "Calibration", quantity: 2, unit_price: 100, discount_percent: 0, tax_code: "VAT", tax_rate: 16 }, { description: "Seal", quantity: 1, unit_price: 50, discount_percent: 10, tax_code: "VAT", tax_rate: 16, item_external_id: "3" }],
} };

describe("Sage Business Cloud mapping", () => {
  it("builds an invoice with our number, exclusive prices and mapped tax types", () => {
    const c = sageRequestFor(invoice, settings);
    expect(c.path).toBe("TaxInvoice/Save");
    expect(c.query).toEqual({ useSystemDocumentNumber: "false" });
    const b = c.body as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(b).toMatchObject({ CustomerId: 901, DocumentNumber: "INV-2026-01044", Date: "2026-12-17", DueDate: "2027-01-16", Inclusive: false, Reference: "PO 9" });
    expect(b["Lines"][0]).toEqual({ SelectionId: 77, TaxTypeId: 1, Description: "Calibration", LineType: 1, Quantity: 2, UnitPriceExclusive: 100, DiscountPercentage: 0 });
    expect(b["Lines"][1]).toMatchObject({ SelectionId: 3, LineType: 0, DiscountPercentage: 10 });
  });
  it("credit notes go to CustomerReturn and reference the original invoice", () => {
    const c = sageRequestFor({ ...invoice, entity_type: "credit_note", payload: { ...invoice.payload, number: "CN-2026-0001", original_number: "INV-2026-01044" } }, settings);
    expect(c.path).toBe("CustomerReturn/Save");
    expect((c.body as Record<string, unknown>)["Reference"]).toBe("INV-2026-01044");
  });
  it("refuses before calling Sage when settings are missing, instead of guessing", () => {
    expect(() => sageRequestFor(invoice, { ...settings, tax_type_map: {} })).toThrow(SageMappingError);
    expect(() => sageRequestFor(invoice, { ...settings, line_selection_id: undefined })).toThrow(/Default line/);
    expect(() => sageRequestFor({ ...invoice, payload: { ...invoice.payload, customer_external_id: null } }, settings)).toThrow(/client's Sage id/);
    expect(() => sageRequestFor(invoice, { ...settings, sage_currency: "USD" })).toThrow(/foreign-currency/);
    expect(() => sageRequestFor({ entity_type: "item", local_id: "i", payload: {} }, settings)).toThrow(/price items/);
    expect(() => sageRequestFor({ entity_type: "payment", local_id: "p", payload: { customer_external_id: "901", amount: 5 } }, { ...settings, bank_account_id: undefined })).toThrow(/bank account/);
  });
  it("untaxed lines need no tax type", () => {
    const b = sageRequestFor({ ...invoice, payload: { ...invoice.payload, lines: [{ description: "x", quantity: 1, unit_price: 1, tax_code: null, tax_rate: 0 }] } }, { ...settings, tax_type_map: {} }).body as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(b["Lines"][0]["TaxTypeId"]).toBeUndefined();
  });
  it("builds customers and receipts", () => {
    const cust = sageRequestFor({ entity_type: "customer", local_id: "c", payload: { name: "Yalelo", email: "a@b.zm", tpin: "1002003004", address: "Plot 5, Siavonga\nSouthern" } }, settings);
    expect(cust.body).toMatchObject({ Name: "Yalelo", Email: "a@b.zm", TaxReference: "1002003004", Active: true, PostalAddress01: "Plot 5", PostalAddress02: "Siavonga", PostalAddress03: "Southern" });
    const rec = sageRequestFor({ entity_type: "payment", local_id: "p", payload: { receipt_number: "RCT-2026-0002", payment_date: "2026-12-17", amount: 100, currency: "ZMW", customer_external_id: "901", allocations: [{ number: "INV-2026-01044" }] } }, settings);
    expect(rec).toMatchObject({ path: "CustomerReceipt/Save", body: { CustomerId: 901, Total: 100, BankAccountId: 5, DocumentNumber: "RCT-2026-0002", Description: "Payment for INV-2026-01044" } });
    expect((rec.body as Record<string, unknown>)["PaymentMethod"]).toBeUndefined();
  });
  it("reads ids, errors, lists and receipts defensively", () => {
    expect(sageIdFrom({ ID: 5001 })).toBe("5001");
    expect(() => sageIdFrom({})).toThrow();
    expect(sageErrorMessage(400, { Message: "The request is invalid.", ModelState: { "x.TaxTypeId": ["TaxTypeId is invalid"] } })).toBe("Sage 400: The request is invalid.; TaxTypeId is invalid");
    expect(sageErrorMessage(401, null)).toMatch(/refused the sign-in/);
    expect(sageResults({ TotalResults: 1, Results: [{ ID: 1 }] })).toHaveLength(1);
    expect(sageResults([{ ID: 1 }, { ID: 2 }])).toHaveLength(2);
    expect(receiptFrom({ ID: 9, CustomerId: 901, Date: "2026-12-10T00:00:00", Total: 50, Reference: "EFT" })).toEqual({ externalId: "9", customerExternalId: "901", date: "2026-12-10", amount: 50, reference: "EFT" });
    expect(receiptFrom({ ID: 9, CustomerId: 901, Date: "2026-12-10", Total: 0 })).toBeNull();
    expect(addressLines("a,b,c,d,e,f")).toHaveProperty("PostalAddress05", "e");
  });
  it("puts the key and company on the URL and signs in with Basic auth", () => {
    const url = new URL(sageUrl(settings, "k-1", { method: "GET", path: "Company/Get" }));
    expect(url.origin + url.pathname).toBe("https://accounting.sageone.co.za/api/2.0.0/Company/Get");
    expect(url.searchParams.get("apikey")).toBe("k-1");
    expect(url.searchParams.get("companyid")).toBe("12345");
    expect(basicAuth("ann@stgl.zm", "pässword")).toBe(`Basic ${Buffer.from("ann@stgl.zm:pässword").toString("base64")}`);
    expect(() => sageUrl({}, "k", { method: "GET", path: "x" })).toThrow(/company id/);
  });
});
