import { call, type Row } from "@/lib/live/api";
import { clientAuth } from "@/lib/client-auth";

/**
 * Finance backend wrappers. Every function maps 1:1 to a permission-checked SQL function from
 * migrations 0013+ (finance foundation, sales documents, payments). The UI only decides what to
 * OFFER from `permissions`; the database decides what is ALLOWED.
 */

export type FinancePermission =
  | "finance.documents.view" | "finance.documents.manage" | "finance.documents.issue"
  | "finance.payments.record" | "finance.revenue.view" | "finance.settings.manage" | "jobs.completed.view";

export interface FinanceSettingsRow extends Row {
  organization_id: string; vat_registered: boolean; tpin: string | null; base_currency: string; enabled_currencies: string[];
  default_payment_term_id: string | null; quote_validity_days: number; approval_threshold: number | null;
  footers: Record<string, string>; zra_enabled: boolean; zra_vsdc_url: string | null; zra_branch_id: string | null; zra_device_serial: string | null;
  reminder_days: number[];
}
export interface TaxCode extends Row { id: string; code: string; label: string; is_default: boolean; zra_category: string | null; status: string; rate: number | null; rates: { rate: number; effective_from: string }[] }
export interface BankAccount extends Row { id: string; label: string; bank_name: string | null; branch: string | null; account_name: string | null; account_number: string | null; swift_code: string | null; mobile_money_number: string | null; currency: string; show_on: string[]; sort_order: number; status: string }
export interface PaymentTerm extends Row { id: string; name: string; days: number; status: string }
export interface PaymentMethod extends Row { id: string; name: string; status: string }
export interface DocumentSequence extends Row { document_type: string; prefix: string; pattern: string; next_number: number; reset_period: "yearly" | "never"; current_period: string | null }
export interface DocumentTemplate extends Row { id: string; name: string; document_type: string; layout: TemplateLayout; sample_object_key: string | null; is_default: boolean; status: string }
export interface TemplateLayout {
  accent?: string; logo?: "left" | "right" | "center" | "none"; font?: "sans" | "serif"; title?: Record<string, string>;
  showBankDetails?: boolean; showSignature?: boolean; showTerms?: boolean; columns?: string[]; headerNote?: string; notes?: string;
}
export interface CompanyBranding extends Row { legal_name: string; trading_name: string | null; address: string | null; phone: string | null; email: string | null; website: string | null; registration_number: string | null; tax_number: string | null; logo_public_url: string | null }

export interface FinanceSettingsBundle {
  settings: FinanceSettingsRow; permissions: FinancePermission[]; tax_codes: TaxCode[]; bank_accounts: BankAccount[];
  payment_terms: PaymentTerm[]; payment_methods: PaymentMethod[]; sequences: DocumentSequence[]; templates: DocumentTemplate[];
  company: CompanyBranding | null;
}

export interface PriceItem extends Row { id: string; code: string; name: string; description: string | null; category: string; unit: string; unit_price: number; currency: string; tax_code_id: string | null; tax_code: string | null; status: string }

export const getFinanceSettings = (organizationId: string) => call<FinanceSettingsBundle>("get_finance_settings", { p_organization_id: organizationId });
export const getMyFinancePermissions = (organizationId: string) => call<FinancePermission[]>("get_my_finance_permissions", { p_organization_id: organizationId });
export const listPriceItems = (organizationId: string, opts: { search?: string; includeArchived?: boolean } = {}) =>
  call<PriceItem[]>("list_price_items", { p_organization_id: organizationId, p_search: opts.search ?? null, p_include_archived: opts.includeArchived ?? false });

export const saveFinanceSettings = (organizationId: string, settings: Partial<FinanceSettingsRow>, reason: string) =>
  call<FinanceSettingsRow>("save_finance_settings", { p_organization_id: organizationId, p_settings: settings, p_reason: reason });
export const saveTaxCode = (organizationId: string, a: { id: string | null; code: string; label: string; rate: number; effectiveFrom: string; isDefault: boolean; zraCategory?: string | null }) =>
  call<TaxCode>("save_tax_code", { p_organization_id: organizationId, p_tax_code_id: a.id, p_code: a.code, p_label: a.label, p_rate: a.rate, p_effective_from: a.effectiveFrom, p_is_default: a.isDefault, p_zra_category: a.zraCategory ?? null });
export const saveBankAccount = (organizationId: string, id: string | null, fields: Partial<BankAccount>) =>
  call<BankAccount>("save_bank_account", { p_organization_id: organizationId, p_bank_account_id: id, p_fields: fields });
export const savePaymentTerm = (organizationId: string, id: string | null, name: string, days: number) =>
  call<PaymentTerm>("save_payment_term", { p_organization_id: organizationId, p_payment_term_id: id, p_name: name, p_days: days });
export const savePaymentMethod = (organizationId: string, id: string | null, name: string) =>
  call<PaymentMethod>("save_payment_method", { p_organization_id: organizationId, p_payment_method_id: id, p_name: name });
export const savePriceItem = (organizationId: string, id: string | null, fields: Partial<PriceItem>) =>
  call<PriceItem>("save_price_item", { p_organization_id: organizationId, p_price_item_id: id, p_fields: fields });
export const saveDocumentSequence = (organizationId: string, s: { documentType: string; prefix: string; pattern: string; nextNumber: number; resetPeriod: string; reason: string }) =>
  call<DocumentSequence & { preview: string }>("save_document_sequence", { p_organization_id: organizationId, p_document_type: s.documentType, p_prefix: s.prefix, p_pattern: s.pattern, p_next_number: s.nextNumber, p_reset_period: s.resetPeriod, p_reason: s.reason });
export const saveDocumentTemplate = (organizationId: string, t: { id: string | null; name: string; documentType: string; layout: TemplateLayout; sampleObjectKey?: string | null; isDefault: boolean }) =>
  call<DocumentTemplate>("save_document_template", { p_organization_id: organizationId, p_template_id: t.id, p_name: t.name, p_document_type: t.documentType, p_layout: t.layout, p_sample_object_key: t.sampleObjectKey ?? null, p_is_default: t.isDefault });
export type FinanceRecordKind = "tax_code" | "bank_account" | "payment_term" | "payment_method" | "price_item" | "document_template";
export const setFinanceRecordStatus = (organizationId: string, kind: FinanceRecordKind, id: string, status: "active" | "archived", reason: string) =>
  call("set_finance_record_status", { p_organization_id: organizationId, p_kind: kind, p_id: id, p_status: status, p_reason: reason });

export const has = (perms: readonly string[] | null | undefined, p: FinancePermission) => !!perms?.includes(p);

// ---- Sales documents, payments, billing (migration 0014) -------------------------------------

export type SalesDocumentType = "quote" | "proforma" | "invoice" | "credit_note" | "debit_note";
export type SalesDocumentStatus = "draft" | "sent" | "accepted" | "declined" | "converted" | "issued" | "void" | "cancelled";
export type PaymentState = "paid" | "partially_paid" | "overdue" | "unpaid" | null;

export interface SalesLineInput {
  description: string; quantity: number; unit?: string | null; unit_price: number; discount_percent?: number | null;
  tax_code_id?: string | null; price_item_id?: string | null; product_id?: string | null;
}
export interface SalesLine extends SalesLineInput { id: string; position: number; tax_code: string | null; tax_rate: number; line_discount: number; line_net: number; line_tax: number; line_total: number }

export interface SalesDocument extends Row {
  id: string; organization_id: string; document_type: SalesDocumentType; number: string | null; status: SalesDocumentStatus; revision: number;
  client_organization_id: string; client_location_id: string | null; client_name: string; client_address: string | null; client_tpin: string | null; client_email: string | null;
  currency: string; exchange_rate: number; issue_date: string | null; due_date: string | null; expiry_date: string | null;
  payment_term_id: string | null; template_id: string | null; reference: string | null; customer_po: string | null; notes: string | null; terms: string | null; footer: string | null;
  subtotal: number; discount_total: number; tax_total: number; total: number; vat_registered: boolean; seller_tpin: string | null;
  approval_status: "not_required" | "pending" | "approved"; approved_by: string | null; approved_at: string | null;
  source_quote_id: string | null; original_document_id: string | null; job_id: string | null; store_order_id: string | null;
  sent_at: string | null; issued_at: string | null; responded_at: string | null; response_reason: string | null; status_reason: string | null;
  zra_status: "not_applicable" | "pending" | "fiscalised" | "failed"; zra_receipt_number: string | null; zra_signature: string | null; zra_qr_payload: string | null; zra_fiscalised_at: string | null; zra_error: string | null;
  created_via: string; created_at: string; updated_at: string; created_by: string | null;
  balance_due: number | null; amount_paid: number | null; payment_state: PaymentState; is_expired: boolean;
  original_number: string | null; source_quote_number: string | null; job_reference: string | null; order_reference: string | null; site_name: string | null; created_by_name: string | null;
  lines?: SalesLine[] | null; tax_breakdown?: { rate: number; net: number; tax: number }[] | null;
}
export interface SalesDocumentDetail extends SalesDocument {
  lines: SalesLine[]; tax_breakdown: { rate: number; net: number; tax: number }[];
  template: DocumentTemplate | null;
  revisions: { revision: number; event: string; created_at: string; by: string | null }[];
  allocations: { payment_id: string; receipt_number: string; payment_date: string; amount: number; method: string | null; status: string }[];
  related: { id: string; number: string | null; document_type: SalesDocumentType; status: SalesDocumentStatus; total: number }[];
  can_approve: boolean;
}
export interface SalesHeaderInput {
  client_organization_id?: string; client_location_id?: string | null; client_tpin?: string | null; client_email?: string | null; client_address?: string | null;
  currency?: string; exchange_rate?: number; payment_term_id?: string | null; template_id?: string | null; reference?: string | null; customer_po?: string | null;
  notes?: string | null; terms?: string | null; footer?: string | null; original_document_id?: string | null; job_id?: string | null; store_order_id?: string | null;
  expiry_date?: string | null; created_via?: "app" | "assistant" | "sage" | "import";
}
export interface FinanceClient { id: string; name: string; status: string; locations: { id: string; name: string; city: string | null }[]; last_details: { client_tpin: string | null; client_email: string | null; client_address: string | null; currency: string } | null }

export const listFinanceClients = (organizationId: string) => call<FinanceClient[]>("list_finance_clients", { p_organization_id: organizationId });
export const listSalesDocuments = (organizationId: string, f: { type?: SalesDocumentType | null; status?: string | null; clientId?: string | null; search?: string | null; limit?: number; offset?: number } = {}) =>
  call<SalesDocument[]>("list_sales_documents", { p_organization_id: organizationId, p_document_type: f.type ?? null, p_status: f.status ?? null, p_client_organization_id: f.clientId ?? null, p_search: f.search ?? null, p_limit: f.limit ?? 100, p_offset: f.offset ?? 0 });
export const getSalesDocument = (organizationId: string, id: string) => call<SalesDocumentDetail>("get_sales_document", { p_organization_id: organizationId, p_document_id: id });
export const saveSalesDocument = (organizationId: string, a: { id: string | null; type: SalesDocumentType; header: SalesHeaderInput; lines: SalesLineInput[]; expectedRevision?: number | null }) =>
  call<SalesDocument>("save_sales_document", { p_organization_id: organizationId, p_document_id: a.id, p_document_type: a.type, p_header: a.header, p_lines: a.lines, p_expected_revision: a.expectedRevision ?? null });
export const requestSalesDocumentApproval = (organizationId: string, id: string) => call<SalesDocument>("request_sales_document_approval", { p_organization_id: organizationId, p_document_id: id });
export const approveSalesDocument = (organizationId: string, id: string, expectedRevision: number) => call<SalesDocument>("approve_sales_document", { p_organization_id: organizationId, p_document_id: id, p_expected_revision: expectedRevision });
export const issueSalesDocument = (organizationId: string, id: string, expectedRevision: number, issueDate?: string | null) =>
  call<SalesDocument>("issue_sales_document", { p_organization_id: organizationId, p_document_id: id, p_expected_revision: expectedRevision, p_issue_date: issueDate ?? null });
export const setQuoteOutcome = (organizationId: string, id: string, outcome: "accepted" | "declined", reason?: string | null) =>
  call<SalesDocument>("set_quote_outcome", { p_organization_id: organizationId, p_document_id: id, p_outcome: outcome, p_reason: reason ?? null });
export const cancelSalesDocument = (organizationId: string, id: string, reason: string) => call<SalesDocument>("cancel_sales_document", { p_organization_id: organizationId, p_document_id: id, p_reason: reason });
export const convertQuoteToInvoice = (organizationId: string, quoteId: string) => call<SalesDocument>("convert_quote_to_invoice", { p_organization_id: organizationId, p_quote_id: quoteId });
export const createCreditNote = (organizationId: string, invoiceId: string, reason: string, lines?: SalesLineInput[] | null) =>
  call<SalesDocument>("create_credit_note", { p_organization_id: organizationId, p_invoice_id: invoiceId, p_reason: reason, p_lines: lines ?? null });
export const retryZra = (organizationId: string, id: string) => call<SalesDocument>("retry_zra", { p_organization_id: organizationId, p_document_id: id });

export interface BillableJob { id: string; reference: string; job_type: string; status: string; description: string; completed_at: string | null; client_organization_id: string; client_name: string; location_id: string | null; site_name: string | null; repair_outcome: string | null;
  job_card: { id: string; reference: string; revision: number; work_carried_out: string; fault_identified: string; service_date: string } | null;
  invoices: { id: string; number: string | null; status: string; document_type: string }[] }
export const listBillableJobs = (organizationId: string, f: { clientId?: string | null; from?: string | null; to?: string | null; unbilledOnly?: boolean } = {}) =>
  call<BillableJob[]>("list_billable_jobs", { p_organization_id: organizationId, p_client_organization_id: f.clientId ?? null, p_from: f.from ?? null, p_to: f.to ?? null, p_unbilled_only: f.unbilledOnly ?? true, p_limit: 200, p_offset: 0 });
export const createDocumentFromJob = (organizationId: string, jobId: string, type: "invoice" | "quote" | "proforma" = "invoice", priceItemIds: string[] = []) =>
  call<SalesDocument>("create_document_from_job", { p_organization_id: organizationId, p_job_id: jobId, p_document_type: type, p_price_item_ids: priceItemIds });
export const createInvoiceFromOrder = (organizationId: string, orderId: string) => call<SalesDocument>("create_invoice_from_order", { p_organization_id: organizationId, p_order_id: orderId });

export interface Payment extends Row { id: string; client_organization_id: string; client_name: string; receipt_number: string; payment_date: string; amount: number; currency: string; payment_method_id: string | null; method_name: string | null; reference: string | null; notes: string | null; status: "recorded" | "void"; void_reason: string | null; created_via: string; allocated: number; unallocated: number; allocations: { document_id: string; number: string | null; amount: number; status: string }[] }
export interface OpenInvoice { id: string; number: string; issue_date: string; due_date: string | null; currency: string; total: number; balance_due: number }
export const listPayments = (organizationId: string, f: { clientId?: string | null; search?: string | null } = {}) =>
  call<Payment[]>("list_payments", { p_organization_id: organizationId, p_client_organization_id: f.clientId ?? null, p_search: f.search ?? null, p_limit: 200, p_offset: 0 });
export const listOpenInvoices = (organizationId: string, clientId: string, currency?: string | null) =>
  call<OpenInvoice[]>("list_open_invoices", { p_organization_id: organizationId, p_client_organization_id: clientId, p_currency: currency ?? null });
export const recordPayment = (organizationId: string, a: { clientId: string; date: string; amount: number; currency: string; methodId: string | null; reference: string | null; notes: string | null; allocations: { document_id: string; amount: number }[]; via?: string }) =>
  call<Payment>("record_payment", { p_organization_id: organizationId, p_client_organization_id: a.clientId, p_payment_date: a.date, p_amount: a.amount, p_currency: a.currency, p_payment_method_id: a.methodId, p_reference: a.reference, p_notes: a.notes, p_allocations: a.allocations, p_created_via: a.via ?? "app" });
export const allocatePayment = (organizationId: string, paymentId: string, allocations: { document_id: string; amount: number }[]) =>
  call<Payment>("allocate_payment", { p_organization_id: organizationId, p_payment_id: paymentId, p_allocations: allocations });
export const voidPayment = (organizationId: string, paymentId: string, reason: string) => call<Payment>("void_payment", { p_organization_id: organizationId, p_payment_id: paymentId, p_reason: reason });

// Client portal (finance.client.view / finance.client.accept). These run on the CLIENT session
// (clientAuth), never the staff session, so portal sessions stay independent.
async function clientCall<T>(fn: string, args: Row): Promise<T> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- new functions are not in the generated types until regenerated
  const { data, error } = await (clientAuth.rpc as any)(fn, args);
  if (error) throw new Error(/denied|42501/i.test(error.message) ? "You don't have permission to see this." : error.message);
  return data as T;
}
export interface ClientFinanceDocument { id: string; document_type: SalesDocumentType; number: string | null; status: SalesDocumentStatus; issue_date: string | null; due_date: string | null; expiry_date: string | null; currency: string; total: number; balance_due: number | null; payment_state: PaymentState; issuer: string; reference: string | null }
export const clientListFinanceDocuments = (clientOrganizationId: string) => clientCall<ClientFinanceDocument[]>("client_list_finance_documents", { p_client_organization_id: clientOrganizationId });
export const clientGetFinanceDocument = (documentId: string) =>
  clientCall<SalesDocumentDetail & { company: CompanyBranding | null; bank_accounts: BankAccount[]; can_respond: boolean }>("client_get_finance_document", { p_document_id: documentId });
export const clientRespondToQuote = (documentId: string, outcome: "accepted" | "declined", name: string, reason?: string | null) =>
  clientCall<ClientFinanceDocument>("client_respond_to_quote", { p_document_id: documentId, p_outcome: outcome, p_name: name, p_reason: reason ?? null });

// ---- Reports (migration 0015) ---------------------------------------------------------------

export interface FinanceDashboard {
  from: string; to: string; revenue_visible: boolean;
  counts: { draft_documents: number; awaiting_approval: number; open_quotes: number; accepted_quotes: number; unpaid_invoices: number; overdue_invoices: number; zra_failed: number; unbilled_jobs: number };
  outstanding: { currency: string; outstanding: number; overdue: number }[];
  sales?: { currency: string; net: number; tax: number; total: number }[];
  collected?: { currency: string; amount: number }[];
  monthly?: { month: string; currency: string; total: number }[];
  top_clients?: { client_organization_id: string; client_name: string; currency: string; total: number }[];
}
export interface AgedDebtorRow { client_organization_id: string; client_name: string; currency: string; current: number; days_1_30: number; days_31_60: number; days_61_90: number; days_90_plus: number; total: number; oldest_due_date: string }
export interface Statement { client_organization_id: string; client_name: string; currency: string; from: string; to: string; opening_balance: number; closing_balance: number;
  rows: { date: string; kind: string; reference: string; id: string; debit: number | null; credit: number | null; balance: number }[]; company: CompanyBranding | null; bank_accounts: BankAccount[] }
export interface VatSummary { from: string; to: string; rows: { currency: string; tax_code: string; rate: number; net: number; tax: number }[];
  documents: { number: string; document_type: string; issue_date: string; client_name: string; client_tpin: string | null; currency: string; net: number; tax: number; zra_receipt_number: string | null }[] }

export const getFinanceDashboard = (organizationId: string, from?: string | null, to?: string | null) => call<FinanceDashboard>("get_finance_dashboard", { p_organization_id: organizationId, p_from: from ?? null, p_to: to ?? null });
export const getAgedDebtors = (organizationId: string, asOf?: string | null) => call<{ as_of: string; rows: AgedDebtorRow[] }>("get_aged_debtors", { p_organization_id: organizationId, p_as_of: asOf ?? null });
export const getClientStatement = (organizationId: string, clientId: string, currency?: string | null, from?: string | null, to?: string | null) =>
  call<Statement>("get_client_statement", { p_organization_id: organizationId, p_client_organization_id: clientId, p_currency: currency ?? null, p_from: from ?? null, p_to: to ?? null });
export const clientGetStatement = (clientOrganizationId: string, currency?: string | null) => clientCall<Statement>("client_get_statement", { p_client_organization_id: clientOrganizationId, p_issuer_organization_id: null, p_currency: currency ?? null, p_from: null, p_to: null });
export const getVatSummary = (organizationId: string, from: string, to: string) => call<VatSummary>("get_vat_summary", { p_organization_id: organizationId, p_from: from, p_to: to });

/** Email a sent/issued document to the client (server route; permission-checked and audited in SQL). */
/** Thrown when some addresses have not been used for this client before; send again with confirmNew. */
export class NewAddressesError extends Error {
  constructor(readonly addresses: string[]) { super("Confirm the new addresses"); }
}

export async function emailSalesDocument(organizationId: string, documentId: string, to: string[], opts: { requestId: string; confirmNew?: boolean; message?: string | null }) {
  const { supabase } = await import("@/integrations/supabase/client");
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error("Please sign in again.");
  const res = await fetch("/api/public/finance-send", { method: "POST", headers: { Authorization: `Bearer ${data.session.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify({ organizationId, documentId, to, message: opts.message ?? null, requestId: opts.requestId, confirmNewAddresses: opts.confirmNew ?? false }) });
  const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; newAddresses?: string[] };
  if (res.status === 409 && json.newAddresses?.length) throw new NewAddressesError(json.newAddresses);
  if (!res.ok || !json.ok) throw new Error(json.error ?? "The email could not be sent.");
  return json;
}
