import { call, type Row } from "@/lib/live/api";

/** Wrappers for migration 0020 (money out). Each maps 1:1 to a permission-checked SQL function; the
 *  UI only decides what to OFFER from `permissions`, the database decides what is ALLOWED. */
export type PurchasingPermission = "finance.purchases.manage" | "finance.expenses.approve" | "expenses.submit";

export interface Supplier extends Row {
  id: string; name: string; tpin: string | null; email: string | null; phone: string | null; contact_name: string | null; address: string | null;
  currency: string; payment_term_days: number; notes: string | null; status: "active" | "archived"; created_via: "app" | "sage";
  outstanding: number; open_bills: number; open_orders: number;
}
export type PurchaseOrderStatus = "draft" | "sent" | "part_received" | "received" | "closed" | "cancelled";
export interface PurchaseOrderLine { id: string; position: number; description: string; product_id: string | null; product_name: string | null; quantity: number; unit_cost: number; tax_rate: number; line_net: number; line_tax: number; line_total: number; received_quantity: number }
export interface PurchaseOrder extends Row {
  id: string; number: string | null; supplier_id: string; supplier_name: string; status: PurchaseOrderStatus; order_date: string; expected_date: string | null;
  currency: string; reference: string | null; notes: string | null; delivery_address: string | null; subtotal: number; tax_total: number; total: number;
  status_reason: string | null; created_by_name: string | null; billed: number;
  lines?: PurchaseOrderLine[]; receipts?: { id: string; line_id: string; description: string; quantity: number; delivery_note: string | null; received_at: string; received_by_name: string | null }[];
  bills?: SupplierBill[];
}
export type BillState = "paid" | "partially_paid" | "overdue" | "unpaid" | null;
export interface SupplierBill extends Row {
  id: string; supplier_id: string; supplier_name: string; purchase_order_id: string | null; po_number: string | null; supplier_reference: string;
  bill_date: string; due_date: string; currency: string; subtotal: number; tax_total: number; total: number; description: string | null; attachment_key: string | null;
  status: "open" | "void"; void_reason: string | null; created_via: "app" | "sage"; amount_paid: number; balance_due: number; payment_state: BillState;
}
export interface SupplierPayment extends Row {
  id: string; supplier_id: string; supplier_name: string; bill_id: string | null; bill_reference: string | null; payment_number: string; payment_date: string;
  amount: number; currency: string; method_name: string | null; reference: string | null; status: "recorded" | "void"; void_reason: string | null; created_via: string;
}
export interface AgedCreditorRow { supplier_id: string; supplier_name: string; currency: string; current: number; days_1_30: number; days_31_60: number; days_61_90: number; days_90_plus: number; total: number; oldest_due_date: string | null }
export type ExpenseStatus = "submitted" | "approved" | "rejected" | "paid" | "withdrawn";
export interface ExpenseClaim extends Row {
  id: string; claim_number: string; claimant_id: string; claimant_name: string | null; expense_date: string; category: string; description: string;
  amount: number; tax_amount: number; currency: string; job_id: string | null; job_reference: string | null; supplier_name: string | null; receipt_object_key: string | null;
  status: ExpenseStatus; decided_by_name: string | null; decided_at: string | null; decision_note: string | null; paid_at: string | null; paid_reference: string | null; is_mine: boolean; created_at: string;
}
export interface LineInput { description: string; product_id?: string | null; quantity: number; unit_cost: number; tax_rate?: number }

const org = (organizationId: string) => ({ p_organization_id: organizationId });

export const getPurchasingPermissions = (o: string) => call<PurchasingPermission[]>("get_my_purchasing_permissions", org(o));
export const listSuppliers = (o: string, search?: string, includeArchived = false) => call<Supplier[]>("list_suppliers", { ...org(o), p_search: search || null, p_include_archived: includeArchived });
export const saveSupplier = (o: string, id: string | null, fields: Partial<Supplier>) => call<Supplier>("save_supplier", { ...org(o), p_supplier_id: id, p_fields: fields });
export const setSupplierStatus = (o: string, id: string, status: "active" | "archived", reason: string) => call<Supplier>("set_supplier_status", { ...org(o), p_supplier_id: id, p_status: status, p_reason: reason });

export const listPurchaseOrders = (o: string, f: { status?: string | null; supplierId?: string | null; search?: string | null } = {}) =>
  call<PurchaseOrder[]>("list_purchase_orders", { ...org(o), p_status: f.status ?? null, p_supplier_id: f.supplierId ?? null, p_search: f.search || null, p_limit: 200, p_offset: 0 });
export const getPurchaseOrder = (o: string, id: string) => call<PurchaseOrder>("get_purchase_order", { ...org(o), p_purchase_order_id: id });
export const savePurchaseOrder = (o: string, id: string | null, header: Record<string, unknown>, lines: LineInput[]) =>
  call<PurchaseOrder>("save_purchase_order", { ...org(o), p_purchase_order_id: id, p_header: header, p_lines: lines });
export const purchaseOrderAction = (o: string, id: string, action: "send" | "cancel" | "close", reason?: string) =>
  call<PurchaseOrder>("purchase_order_action", { ...org(o), p_purchase_order_id: id, p_action: action, p_reason: reason ?? null });
export const receivePurchaseOrder = (o: string, id: string, lines: { line_id: string; quantity: number }[], deliveryNote?: string, note?: string) =>
  call<PurchaseOrder>("receive_purchase_order", { ...org(o), p_purchase_order_id: id, p_lines: lines, p_delivery_note: deliveryNote || null, p_note: note || null });

export const listSupplierBills = (o: string, f: { state?: string | null; supplierId?: string | null; search?: string | null } = {}) =>
  call<SupplierBill[]>("list_supplier_bills", { ...org(o), p_state: f.state ?? null, p_supplier_id: f.supplierId ?? null, p_search: f.search || null });
export const saveSupplierBill = (o: string, id: string | null, fields: Record<string, unknown>) => call<SupplierBill>("save_supplier_bill", { ...org(o), p_bill_id: id, p_fields: fields });
export const voidSupplierBill = (o: string, id: string, reason: string) => call<SupplierBill>("void_supplier_bill", { ...org(o), p_bill_id: id, p_reason: reason });
export const recordSupplierPayment = (o: string, a: { supplierId: string; billId: string | null; date: string; amount: number; currency?: string | null; method?: string | null; reference?: string | null; notes?: string | null }) =>
  call<SupplierPayment>("record_supplier_payment", { ...org(o), p_supplier_id: a.supplierId, p_bill_id: a.billId, p_payment_date: a.date, p_amount: a.amount,
    p_currency: a.currency ?? null, p_method_name: a.method ?? null, p_reference: a.reference ?? null, p_notes: a.notes ?? null });
export const voidSupplierPayment = (o: string, id: string, reason: string) => call<SupplierPayment>("void_supplier_payment", { ...org(o), p_payment_id: id, p_reason: reason });
export const listSupplierPayments = (o: string, supplierId?: string | null) => call<SupplierPayment[]>("list_supplier_payments", { ...org(o), p_supplier_id: supplierId ?? null, p_limit: 200 });
export const getAgedCreditors = (o: string, asOf?: string | null) => call<{ as_of: string; rows: AgedCreditorRow[] }>("get_aged_creditors", { ...org(o), p_as_of: asOf ?? null });

export const getExpenseCategories = (o: string) => call<{ categories: string[]; base_currency: string }>("get_expense_categories", org(o));
export const saveExpenseCategories = (o: string, categories: string[], reason: string) => call<string[]>("save_expense_categories", { ...org(o), p_categories: categories, p_reason: reason });
export const submitExpenseClaim = (o: string, fields: Record<string, unknown>) => call<ExpenseClaim>("submit_expense_claim", { ...org(o), p_fields: fields });
export const listExpenseClaims = (o: string, scope: "mine" | "all", status?: string | null) => call<ExpenseClaim[]>("list_expense_claims", { ...org(o), p_scope: scope, p_status: status ?? null, p_limit: 200 });
export const withdrawExpenseClaim = (o: string, id: string, reason?: string) => call<ExpenseClaim>("withdraw_expense_claim", { ...org(o), p_claim_id: id, p_reason: reason ?? null });
export const decideExpenseClaim = (o: string, id: string, decision: "approve" | "reject", note?: string) => call<ExpenseClaim>("decide_expense_claim", { ...org(o), p_claim_id: id, p_decision: decision, p_note: note ?? null });
export const markExpenseClaimPaid = (o: string, id: string, paidOn: string, reference?: string) => call<ExpenseClaim>("mark_expense_claim_paid", { ...org(o), p_claim_id: id, p_paid_on: paidOn, p_reference: reference ?? null });

// ---- Sage (purchasing side) ----
export interface SageSupplierRow { external_id: string; sage_name: string | null; sage_balance: number | null; supplier_id: string | null; supplier_name: string | null; local_outstanding: number | null; suggested_supplier_id: string | null; state: "not_linked" | "linked" | "matches" | "differs" }
export interface SageInvoiceRow { external_id: string; document_number: string | null; date: string | null; due_date: string | null; sage_supplier_name: string | null; sage_total: number | null; sage_amount_due: number | null; bill_id: string | null; bill_total: number | null; bill_balance: number | null; supplier_linked: boolean; state: "missing_here" | "total_differs" | "balance_differs" | "matches" }
export interface SageComparison {
  last_pulled: string | null; suppliers: SageSupplierRow[]; local_suppliers_not_in_sage: { supplier_id: string; name: string }[];
  invoices: SageInvoiceRow[]; local_bills_not_in_sage: { bill_id: string; supplier_name: string; supplier_reference: string; bill_date: string; total: number }[];
}
export const getSageComparison = (o: string, connectionId: string) => call<SageComparison>("get_sage_purchasing_comparison", { ...org(o), p_connection_id: connectionId });
export const savePurchasingSync = (o: string, connectionId: string, settings: Record<string, string>, reason: string) =>
  call("save_purchasing_sync_settings", { ...org(o), p_connection_id: connectionId, p_settings: settings, p_reason: reason });
export const linkSageSupplier = (o: string, connectionId: string, supplierId: string, externalId: string, reason: string) =>
  call("link_sage_supplier", { ...org(o), p_connection_id: connectionId, p_supplier_id: supplierId, p_external_id: externalId, p_reason: reason });
export const importSageSupplier = (o: string, connectionId: string, externalId: string) => call<Supplier>("import_sage_supplier", { ...org(o), p_connection_id: connectionId, p_external_id: externalId });
export const importSageInvoice = (o: string, connectionId: string, externalId: string) => call<SupplierBill>("import_sage_supplier_invoice", { ...org(o), p_connection_id: connectionId, p_external_id: externalId });

/** Totals for a purchase-order line list, same rounding as save_purchase_order (2 dp per line). */
export function orderTotals(lines: LineInput[]) {
  let net = 0, tax = 0;
  for (const l of lines) {
    const n = Math.round((Number(l.quantity) || 0) * (Number(l.unit_cost) || 0) * 100) / 100;
    net += n; tax += Math.round(n * (Number(l.tax_rate) || 0)) / 100;
  }
  net = Math.round(net * 100) / 100; tax = Math.round(tax * 100) / 100;
  return { net, tax, total: Math.round((net + tax) * 100) / 100 };
}

/** Receipt photo path in the private expense-receipts bucket: <org>/<user>/<time>-<safe name>. */
export function receiptPath(organizationId: string, userId: string, fileName: string, now = Date.now()) {
  const safe = fileName.toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^-+|-+$/g, "").slice(-80) || "receipt";
  return `${organizationId}/${userId}/${now}-${safe}`;
}
