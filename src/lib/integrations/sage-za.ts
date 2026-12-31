/**
 * Sage Business Cloud Accounting, South Africa region API (accounting.sageone.co.za/api/2.0.0), used
 * for southern African companies. Pure mapping between our pending records (migration 0017,
 * integration_pending) and Sage's request bodies, so it can be unit-tested without a network.
 *
 * Checked against Sage's published help pages (accounting.sageone.co.za/api/2.0.0/Help), Dec 2026:
 *  - Customer/Save: Name (required, <=100), Email, TaxReference (<=30), PostalAddress01..05 (<=100), Active.
 *  - TaxInvoice/Save?useSystemDocumentNumber=false and CustomerReturn/Save: CustomerId, Date, DueDate,
 *    Reference (<=100), DocumentNumber (<=100), Inclusive, Message, Lines[SelectionId, TaxTypeId,
 *    Description, LineType, Quantity, UnitPriceExclusive, DiscountPercentage].
 *  - CustomerReceipt/Save: CustomerId, Date, DocumentNumber, Reference, Description, Total, BankAccountId, PaymentMethod.
 *  - Every call carries ?apikey=…&companyid=… (Sage's API overview) and HTTP Basic sign-in.
 * NOT confirmed until STGL's own Sage company is connected: the LineType values (0 = item, 1 = account
 * is assumed, and both are configurable), PaymentMethod values (sent only when configured), and the
 * list paging parameters used by pullReceipts. A wrong value makes Sage reject the call; it never
 * writes bad data here. See docs/integrations/sage-sync.md.
 */

export interface SageSettings {
  company_id?: string;
  api_host?: "accounting.sageone.co.za" | "resellers.accounting.sageone.co.za";
  start_date?: string;
  sage_currency?: string;
  tax_type_map?: Record<string, string | number>;
  line_type?: number;
  line_selection_id?: string | number;
  bank_account_id?: string | number;
  payment_method?: number;
  /** Scheduled sync (migration 0019); manual buttons always work. */
  auto_sync?: "off" | "hourly" | "every_6_hours" | "daily";
  /** Money out (migration 0020), saved with save_purchasing_sync_settings. */
  purchasing?: { suppliers?: "push" | "off"; supplier_payments?: "push" | "off"; pull?: "on" | "off" };
  sync?: Partial<Record<"customers" | "items" | "invoices" | "credit_notes" | "payments_out", "push" | "off">> & { payments_in?: "pull" | "off" };
}

export interface PendingItem {
  entity_type: "customer" | "item" | "invoice" | "credit_note" | "payment";
  local_id: string;
  payload: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- shape is per entity_type, from integration_pending_impl
  last_error?: string | null;
}

export interface SageCall { method: "POST" | "GET"; path: string; query?: Record<string, string>; body?: unknown }

/** Thrown before calling Sage when our own data or settings can't make a valid request. */
export class SageMappingError extends Error {}

/** Sage answered and refused. Its message is about the record or the sign-in, so finance staff may see it. */
export class SageReplyError extends Error {}

/** What may be shown and logged. A network failure can quote the full address, which carries the API key. */
export function sageFailureText(e: unknown): string {
  if (e instanceof SageMappingError) return `Not sent: ${e.message}`;
  if (e instanceof SageReplyError) return e.message;
  return "Sage could not be reached. Try again.";
}

const cut = (v: unknown, n: number) => (v == null ? undefined : String(v).trim().slice(0, n) || undefined);
const num = (v: unknown) => Number(v);
const sageId = (v: unknown, what: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new SageMappingError(`${what} is not a Sage id`);
  return n;
};

export function addressLines(address: string | null | undefined): Record<string, string> {
  const parts = (address ?? "").split(/\r?\n|,/).map((p) => p.trim()).filter(Boolean);
  const out: Record<string, string> = {};
  parts.slice(0, 5).forEach((p, i) => { out[`PostalAddress0${i + 1}`] = p.slice(0, 100); });
  return out;
}

export function taxTypeFor(settings: SageSettings, code: string | null | undefined, rate: number): number | undefined {
  const map = settings.tax_type_map ?? {};
  const hit = code ? map[code] ?? map[code.toUpperCase()] : undefined;
  if (hit != null && hit !== "") return sageId(hit, `Tax code ${code}'s Sage tax type`);
  if (rate === 0 && map["NONE"] == null) return undefined; // untaxed line: let Sage use its default
  const fallback = map["default"];
  if (fallback != null && fallback !== "") return sageId(fallback, "Default Sage tax type");
  throw new SageMappingError(`Tax code ${code ?? "(none)"} at ${rate}% has no Sage tax type. Add it under Sage settings → Tax types.`);
}

function commercialLines(settings: SageSettings, lines: Record<string, any>[]) { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!lines.length) throw new SageMappingError("The document has no lines");
  return lines.map((l) => {
    const item = l["item_external_id"];
    const selection = item ?? settings.line_selection_id;
    if (selection == null || selection === "") throw new SageMappingError("Choose the Sage sales account or item to post lines to (Sage settings → Default line).");
    const tax = taxTypeFor(settings, l["tax_code"], num(l["tax_rate"]));
    return {
      SelectionId: sageId(selection, "The line's Sage account/item"),
      ...(tax != null ? { TaxTypeId: tax } : {}),
      Description: cut(l["description"], 500) ?? "Item",
      LineType: item != null ? 0 : (settings.line_type ?? 1),
      Quantity: num(l["quantity"]),
      UnitPriceExclusive: num(l["unit_price"]),
      DiscountPercentage: num(l["discount_percent"] ?? 0),
    };
  });
}

function checkCurrency(settings: SageSettings, currency: string, label: string) {
  if (settings.sage_currency && currency && settings.sage_currency.toUpperCase() !== currency.toUpperCase()) {
    throw new SageMappingError(`${label} is in ${currency}; the Sage company keeps ${settings.sage_currency}. Enter foreign-currency documents in Sage by hand for now.`);
  }
}

/** The Sage request for one pending record. */
export function sageRequestFor(item: PendingItem, settings: SageSettings): SageCall {
  const p = item.payload;
  switch (item.entity_type) {
    case "customer":
      return { method: "POST", path: "Customer/Save", body: {
        Name: cut(p["name"], 100) ?? "Client", Email: cut(p["email"], 100), TaxReference: cut(p["tpin"], 30), Active: true, ...addressLines(p["address"]),
      } };
    case "invoice":
    case "credit_note": {
      checkCurrency(settings, p["currency"], `${p["number"]}`);
      const isCredit = item.entity_type === "credit_note";
      return { method: "POST", path: isCredit ? "CustomerReturn/Save" : "TaxInvoice/Save", query: { useSystemDocumentNumber: "false" }, body: {
        CustomerId: sageId(p["customer_external_id"], "The client's Sage id"),
        Date: p["issue_date"], DueDate: p["due_date"] ?? p["issue_date"],
        DocumentNumber: cut(p["number"], 100),
        Reference: cut(isCredit ? (p["original_number"] ?? p["reference"]) : p["reference"], 100),
        Inclusive: false,
        Message: cut(p["notes"], 8000),
        Lines: commercialLines(settings, p["lines"] ?? []),
      } };
    }
    case "payment": {
      checkCurrency(settings, p["currency"], `${p["receipt_number"]}`);
      if (settings.bank_account_id == null || settings.bank_account_id === "") throw new SageMappingError("Choose the Sage bank account receipts go into (Sage settings → Bank account).");
      const allocated = (p["allocations"] ?? []).map((a: Record<string, unknown>) => a["number"]).filter(Boolean).join(", ");
      return { method: "POST", path: "CustomerReceipt/Save", query: { useSystemDocumentNumber: "false" }, body: {
        CustomerId: sageId(p["customer_external_id"], "The client's Sage id"),
        Date: p["payment_date"], DocumentNumber: cut(p["receipt_number"], 100), Reference: cut(p["reference"], 100),
        Description: cut(allocated ? `Payment for ${allocated}` : `Receipt ${p["receipt_number"]}`, 100),
        Total: num(p["amount"]), BankAccountId: sageId(settings.bank_account_id, "The Sage bank account"),
        ...(settings.payment_method != null ? { PaymentMethod: settings.payment_method } : {}),
      } };
    }
    case "item":
      throw new SageMappingError("Sending price items to Sage Business Cloud isn't supported. Link them to existing Sage items instead, or leave item sync off.");
  }
}

/** Sage answers a Save with the saved record; its ID is what we store. */
export function sageIdFrom(response: unknown): string {
  const id = (response as Record<string, unknown> | null)?.["ID"] ?? (response as Record<string, unknown> | null)?.["Id"];
  if (id == null || id === "" || id === 0) throw new SageReplyError("Sage saved the record but did not return its id");
  return String(id);
}

/** A readable message from a Sage error body (Message, or ModelState validation messages). */
export function sageErrorMessage(status: number, body: unknown): string {
  const b = body as Record<string, any> | null; // eslint-disable-line @typescript-eslint/no-explicit-any
  const parts: string[] = [];
  if (b && typeof b === "object") {
    if (typeof b["Message"] === "string") parts.push(b["Message"]);
    const ms = b["ModelState"];
    if (ms && typeof ms === "object") for (const v of Object.values(ms)) if (Array.isArray(v)) parts.push(...v.map(String));
  } else if (typeof body === "string" && body.trim()) parts.push(body.trim().slice(0, 300));
  const auth = status === 401 || status === 403 ? "Sage refused the sign-in (check the API key, user and company id). " : "";
  return `${auth}Sage ${status}${parts.length ? `: ${parts.join("; ")}` : ""}`.slice(0, 1000);
}

/** List results: Sage returns { TotalResults, ReturnedResults, Results: [...] }; accept a bare array too. */
export function sageResults(body: unknown): Record<string, unknown>[] {
  if (Array.isArray(body)) return body as Record<string, unknown>[];
  const r = (body as Record<string, unknown> | null)?.["Results"];
  return Array.isArray(r) ? (r as Record<string, unknown>[]) : [];
}

export interface PulledReceipt { externalId: string; customerExternalId: string; date: string; amount: number; reference: string | null }

export function receiptFrom(r: Record<string, unknown>): PulledReceipt | null {
  const id = r["ID"], customer = r["CustomerId"], date = r["Date"], total = Number(r["Total"]);
  if (id == null || customer == null || typeof date !== "string" || !(total > 0)) return null;
  return { externalId: String(id), customerExternalId: String(customer), date: date.slice(0, 10), amount: total,
    reference: (r["Reference"] as string) || (r["DocumentNumber"] as string) || null };
}

export function sageUrl(settings: SageSettings, apiKey: string, call: SageCall): string {
  const host = settings.api_host ?? "accounting.sageone.co.za";
  if (!settings.company_id) throw new SageMappingError("Enter the Sage company id (Sage settings → Company id).");
  const q = new URLSearchParams({ ...(call.query ?? {}), apikey: apiKey, companyid: String(settings.company_id) });
  return `https://${host}/api/2.0.0/${call.path}?${q.toString()}`;
}

export function basicAuth(user: string, password: string): string {
  const bytes = new TextEncoder().encode(`${user}:${password}`);
  let bin = "";
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return `Basic ${btoa(bin)}`;
}
