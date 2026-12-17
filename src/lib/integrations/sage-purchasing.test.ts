import { describe, expect, it } from "vitest";
import { sagePurchasingRequest, supplierFromSage, supplierInvoiceFromSage } from "@/lib/integrations/sage-purchasing";
import { SageMappingError } from "@/lib/integrations/sage-za";

describe("sagePurchasingRequest", () => {
  it("maps a supplier onto Supplier/Save with confirmed fields only", () => {
    const c = sagePurchasingRequest({ entity_type: "supplier", local_id: "x", payload: { name: "Avery Parts Ltd", tpin: "2000000001", email: "a@b.test", phone: "+260", address: "Plot 5, Lusaka" } }, {});
    expect(c).toMatchObject({ method: "POST", path: "Supplier/Save" });
    expect(c.body).toEqual({ Name: "Avery Parts Ltd", TaxReference: "2000000001", ContactName: undefined, Telephone: "+260", Email: "a@b.test", Active: true, PostalAddress01: "Plot 5", PostalAddress02: "Lusaka" });
  });
  it("maps a supplier payment and refuses without a bank account, Sage supplier id or matching currency", () => {
    const item = { entity_type: "supplier_payment" as const, local_id: "x", payload: { payment_number: "SP-2026-0001", payment_date: "2026-12-17", amount: 2150, currency: "ZMW", reference: "EFT 77", bill_reference: "AV-1001", supplier_external_id: "501" } };
    const c = sagePurchasingRequest(item, { bank_account_id: "5" });
    expect(c).toMatchObject({ path: "SupplierPayment/Save", query: { useSystemDocumentNumber: "false" } });
    expect(c.body).toMatchObject({ SupplierId: 501, Date: "2026-12-17", DocumentNumber: "SP-2026-0001", Reference: "EFT 77", Description: "Payment for AV-1001", Total: 2150, BankAccountId: 5 });
    expect(() => sagePurchasingRequest(item, {})).toThrow(SageMappingError);
    expect(() => sagePurchasingRequest({ ...item, payload: { ...item.payload, supplier_external_id: null } }, { bank_account_id: "5" })).toThrow(/Sage id/);
    expect(() => sagePurchasingRequest(item, { bank_account_id: "5", sage_currency: "ZAR" })).toThrow(/ZAR/);
  });
});

describe("reading Sage rows", () => {
  it("lands a supplier with its Sage balance", () => {
    expect(supplierFromSage({ ID: 501, Name: "Avery", Balance: 6150.004, Mobile: "097", PostalAddress01: "Plot 5", PostalAddress02: "Lusaka", Active: true, Category: { ID: 1 } }))
      .toMatchObject({ external_id: "501", data: { name: "Avery", balance: 6150, phone: "097", address: "Plot 5, Lusaka", active: true }, raw: { ID: 501, Name: "Avery" } });
    expect(supplierFromSage({ Name: "no id" })).toBeNull();
  });
  it("reads supplier invoices defensively and leaves unknown fields empty", () => {
    expect(supplierInvoiceFromSage({ ID: 9001, Supplier: { ID: 501, Name: "Avery" }, DocumentNumber: "AV-1", Date: "2026-12-01T00:00:00", DueDate: "2026-12-31T00:00:00", Total: 6150, Tax: 848.28, AmountDue: 4000 }))
      .toEqual({ external_id: "9001", raw: { ID: 9001, DocumentNumber: "AV-1", Date: "2026-12-01T00:00:00", DueDate: "2026-12-31T00:00:00", Total: 6150, Tax: 848.28, AmountDue: 4000 },
        data: { supplier_external_id: "501", supplier_name: "Avery", document_number: "AV-1", reference: null, date: "2026-12-01", due_date: "2026-12-31", total: 6150, tax: 848.28, amount_due: 4000 } });
    expect(supplierInvoiceFromSage({ ID: 1, Total: "abc" })!.data).toMatchObject({ total: null, date: null, document_number: null, supplier_external_id: null });
  });
});
