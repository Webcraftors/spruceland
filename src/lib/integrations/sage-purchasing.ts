/**
 * Sage Business Cloud Accounting (South Africa API 2.0.0) mapping for money out: suppliers and supplier
 * payments going TO Sage, and suppliers and supplier invoices coming FROM Sage into the landing area
 * (migration 0020, integration_sage_records). Pure functions, unit-tested without a network.
 *
 * Checked against Sage's published help pages (resellers.accounting.sageone.co.za/api/2.0.0/Help), Dec 2026:
 *  - Supplier/Save: Name, TaxReference, ContactName, Telephone, Mobile, Email, Active,
 *    PostalAddress01..05; Balance is read-only (what Sage says is owed to the supplier).
 *  - SupplierPayment/Save?useSystemDocumentNumber=…: SupplierId, Date, DocumentNumber, Reference,
 *    Description, Total, BankAccountId, PaymentMethod.
 * NOT confirmed: the field names of SupplierInvoice/Get rows. They are read defensively (several likely
 * names, else null) and only used for display, comparison and a person's explicit "Record here";
 * a missing number, date or total makes that import refuse rather than guess. Nothing is sent to Sage
 * for supplier invoices.
 */
import { addressLines, SageMappingError, type SageCall, type SageSettings } from "@/lib/integrations/sage-za";

export interface PurchasingItem {
  entity_type: "supplier" | "supplier_payment";
  local_id: string;
  payload: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- shape per entity_type, from integration_purchasing_pending_impl
  last_error?: string | null;
}

const cut = (v: unknown, n: number) => (v == null ? undefined : String(v).trim().slice(0, n) || undefined);
const sageId = (v: unknown, what: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new SageMappingError(`${what} is not a Sage id`);
  return n;
};

export function sagePurchasingRequest(item: PurchasingItem, settings: SageSettings): SageCall {
  const p = item.payload;
  if (item.entity_type === "supplier") {
    return { method: "POST", path: "Supplier/Save", body: {
      Name: cut(p["name"], 100) ?? "Supplier", TaxReference: cut(p["tpin"], 30), ContactName: cut(p["contact_name"], 100),
      Telephone: cut(p["phone"], 30), Email: cut(p["email"], 100), Active: true, ...addressLines(p["address"]),
    } };
  }
  const want = settings.sage_currency?.toUpperCase();
  if (want && p["currency"] && String(p["currency"]).toUpperCase() !== want) {
    throw new SageMappingError(`Payment ${p["payment_number"]} is in ${p["currency"]}; this Sage company keeps ${want}.`);
  }
  if (settings.bank_account_id == null || settings.bank_account_id === "") throw new SageMappingError("Choose the Sage bank account payments come from (Sage settings → Bank account).");
  return { method: "POST", path: "SupplierPayment/Save", query: { useSystemDocumentNumber: "false" }, body: {
    SupplierId: sageId(p["supplier_external_id"], "The supplier's Sage id"),
    Date: p["payment_date"], DocumentNumber: cut(p["payment_number"], 100), Reference: cut(p["reference"], 100),
    Description: cut(p["bill_reference"] ? `Payment for ${p["bill_reference"]}` : `Payment ${p["payment_number"]}`, 100),
    Total: Number(p["amount"]), BankAccountId: sageId(settings.bank_account_id, "The Sage bank account"),
    ...(settings.payment_method != null ? { PaymentMethod: settings.payment_method } : {}),
  } };
}

export interface LandedRow { external_id: string; data: Record<string, unknown>; raw: Record<string, unknown> }

const pick = (r: Record<string, unknown>, ...keys: string[]) => {
  for (const k of keys) {
    const path = k.split(".");
    let v: unknown = r;
    for (const p of path) v = v && typeof v === "object" ? (v as Record<string, unknown>)[p] : undefined;
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return null;
};
const money = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 100) / 100);
const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const text = (v: unknown, n = 200) => (v == null ? null : String(v).trim().slice(0, n) || null);

/** Keeps the raw Sage row small enough to store for later checks. */
function trimRaw(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) if (v == null || ["string", "number", "boolean"].includes(typeof v)) out[k] = typeof v === "string" ? v.slice(0, 200) : v;
  return JSON.stringify(out).length > 6000 ? {} : out;
}

export function supplierFromSage(r: Record<string, unknown>): LandedRow | null {
  const id = pick(r, "ID", "Id");
  if (id == null) return null;
  const address = ["PostalAddress01", "PostalAddress02", "PostalAddress03", "PostalAddress04", "PostalAddress05"].map((k) => text(r[k], 100)).filter(Boolean).join(", ");
  return { external_id: String(id), raw: trimRaw(r), data: {
    name: text(r["Name"], 100), tax_reference: text(r["TaxReference"], 30), email: text(r["Email"], 100),
    phone: text(pick(r, "Telephone", "Mobile"), 30), contact_name: text(r["ContactName"], 100), address: address || null,
    balance: money(r["Balance"]), active: typeof r["Active"] === "boolean" ? r["Active"] : null,
  } };
}

/** Unconfirmed field names: see the header comment. */
export function supplierInvoiceFromSage(r: Record<string, unknown>): LandedRow | null {
  const id = pick(r, "ID", "Id");
  if (id == null) return null;
  const supplierId = pick(r, "SupplierId", "Supplier.ID", "Supplier.Id");
  return { external_id: String(id), raw: trimRaw(r), data: {
    supplier_external_id: supplierId == null ? null : String(supplierId),
    supplier_name: text(pick(r, "SupplierName", "Supplier.Name"), 100),
    document_number: text(pick(r, "DocumentNumber", "SupplierInvoiceNumber", "InvoiceNumber"), 100),
    reference: text(r["Reference"], 200),
    date: day(r["Date"]), due_date: day(r["DueDate"]),
    total: money(r["Total"]), tax: money(pick(r, "Tax", "TotalTax")), amount_due: money(pick(r, "AmountDue", "Outstanding", "Balance")),
  } };
}
