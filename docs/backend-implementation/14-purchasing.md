# 14 — Purchasing and expenses (money out)

Status: **installed in code, migration committed, NOT applied.** Database still paused.

Build plan items C1–C4 (`docs/remaining-build-plan-2026-12-16.md`). Owner asked (2026-12-17) that supplier details
"have where to land" when syncing with Sage, so they can be compared with the app.

## What is installed
- Migration `drizzle/migrations/0020_purchasing_and_expenses.sql` (not applied).
  - Permissions: `finance.purchases.manage` (Owner, Accountant, Admin), `finance.expenses.approve` (Owner, Accountant).
  - Numbering: `purchase_order` (PO), `supplier_payment` (SP), `expense_claim` (EXP) added to `document_sequences`;
    start numbers configurable like the other documents.
  - Tables (RLS on, no grants, function-only): `suppliers`, `purchase_orders`, `purchase_order_lines`,
    `goods_receipts` (append-only), `supplier_bills`, `supplier_payments`, `expense_claims`,
    `integration_sage_records` (raw copy of Sage suppliers / supplier invoices).
  - `finance_settings.expense_categories` (editable list).
  - Functions: suppliers (list/save/archive), purchase orders (save draft, send/cancel/close, receive),
    supplier bills (save, void with reason), supplier payments (record, void with reason), aged creditors,
    expense claims (submit, list, withdraw, approve/reject with reason, mark paid), Sage landing/compare/import,
    and service-role cron wrappers. Nothing hard-deletes.
- Receiving a purchase order calls the existing `record_stock_movement(..., 'receipt', ...)`, so it needs
  `inventory.manage` as well (enforced by that function, not bypassed).
- Expense receipts go to a private `expense-receipts` storage bucket under `<org>/<user>/...`; the storage
  policies to add are written at the foot of 0020.
- UI: Financials → **Purchases** (suppliers, purchase orders, supplier bills, supplier payments, aged creditors)
  and **Expense claims** (approvers); **Expenses** page in the sidebar for every staff member (own claims);
  Sage → **Suppliers & bills** (send suppliers, read from Sage, compare, link / add here / record here).
- Sage (Business Cloud): suppliers are pushed (`Supplier/Save`); supplier payments only if switched on
  (default off, to avoid entering them twice); Sage suppliers and supplier invoices are read into
  `integration_sage_records` and compared. Same-name suppliers are suggested, never linked automatically.

## Tested
- Stub-tested: `scripts/sql-test/run.sh 0013 0014 0015 0016 0017 0019 0020` on local PostgreSQL 16 — all passed
  (suppliers, PO send/receive/close, partial receipt, bills, payments, overpayment refused, aged creditors,
  expense submit/approve/reject/own-claim refused, Sage landing, comparison states, import, cron).
- Unit tests (mocked network): Sage purchasing request builders and readers, scheduled run with purchasing,
  "reading off" case, order totals. Full suite 145/145.
- Mocked-network click-through: 8 new steps in `scripts/e2e/mocked-walkthrough.cjs` (26/26 pass).
- Type check and build pass.

## Not tested / needs confirming once live
- Nothing against the real database or real Sage.
- Sage `SupplierInvoice/Get` field names are **not confirmed** from Sage's documentation; they are read
  defensively (several names tried) and only used for comparison and explicit "record here". Nothing is pushed
  for supplier invoices.
- Attaching a scan to a supplier bill is not wired in the UI (the `finance-files` write policy only covers
  settings/document managers).
- Mileage claims (C5) not built: needs the rate per km.

## To switch on
Apply 0020 after 0019, create the private `expense-receipts` bucket and its policies (foot of 0020), then the
existing Sage cron route picks up purchasing automatically.
