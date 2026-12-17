# 10 — Financials (Phases 1–3 of the remaining build plan)

Status: **installed in code, migrations committed but NOT applied** (hosted database paused). Owner decisions behind
this: `docs/remaining-build-plan-2026-12-16.md` sections 3–5 and 11.

## Migrations (apply in order after 0012, then regenerate `src/integrations/supabase/types.ts`)
| File | What it adds |
|---|---|
| `0013_finance_foundation.sql` | Seven finance permissions; Accountant role (STGL); `finance_settings`, `tax_codes` + `tax_code_rates` (effective-dated), `bank_accounts`, `payment_terms`, `payment_methods`, `price_items`, `document_sequences`, `document_templates`; defaults per STGL org; gapless numbering (`next_document_number`, internal); settings read/save functions with reasons; archive/restore (no deletes). Storage policies for the private `finance-files` bucket are at the foot of the file, commented: create the bucket first. |
| `0014_sales_documents_and_payments.sql` | Client permissions `finance.client.view/accept`; `sales_documents` (quote, pro-forma, invoice, credit note, debit note), lines, append-only revisions, `payments`, `payment_allocations`; save/approve/issue/cancel/convert/credit-note; job → document, store order → invoice; payments, allocation, void; ZRA result recording (service role) and retry; client-portal reads and quote response; `record_document_email`. |
| `0015_finance_reports.sql` | `get_finance_dashboard` (revenue block only with `finance.revenue.view`), `get_aged_debtors`, `get_client_statement`, `client_get_statement`, `get_vat_summary` (revenue permission). |

Rules kept: every table RLS on with no table grants; every function `SECURITY DEFINER`, `search_path=''`, checks the
caller (`can_finance` → `is_active_user` + `has_org_permission`, or platform admin), EXECUTE revoked from PUBLIC/anon;
internal helpers revoked from `authenticated`; every change writes `audit_logs`; nothing hard-deletes (drafts become
`void`, numbered quotes `cancelled`, issued documents are final and corrected with credit notes, payments are voided).

## Who can do what
| Permission | Owner | Accountant | Admin | Others |
|---|---|---|---|---|
| documents.view / manage / issue, payments.record, jobs.completed.view | yes | yes | yes | no |
| settings.manage | yes | yes | no | no |
| revenue.view (sales and collection totals, top clients, VAT summary) | yes | yes | **no** | no |
| Client Admin (client org): see own quotes/invoices/statement, accept or decline quotes | | | | client |

## Screens
`/financials` tabs: Overview, Quotations, Invoices, Credit notes, Payments, Ready to bill, Reports, Sage, Settings.
Organization → Finance settings tab (Super Admin can configure any issuing organization). Client 360 → Commercial.
Client portal → Quotes & invoices (`/client/app/billing`). Print/PDF: `/document/<id>` (staff) and
`/document/<id>?portal=client`. Email: `/api/public/finance-send` (user's own session; checked and audited in SQL
before Resend is called). Every screen shows a setup notice instead of an error until its migration is applied.

## Evidence (2026-12-17)
- `bunx tsc --noEmit`, `bun run build`: pass. `bunx vitest run`: 96/96 (money rounding, numbering patterns, CSV
  injection guard, finance email template).
- **Stub-tested SQL** (`scripts/sql-test/run.sh 0013 0014 0015` on local PostgreSQL 16): all passed. The harness uses a
  minimal stand-in for the core schema (`01-core-stub.sql`), clearly not the real one. Covered: permission matrix per
  role; VAT off/on and TPIN rule; effective-dated rate change; numbering continue-from-paper-book, yearly reset,
  no backdating into a closed numbering year; quote revision keeps its number without skipping the counter; approval
  threshold with a second person; issued invoices immutable (trigger); credit notes capped at the invoice total;
  payment allocation limits, currency match, void reverses allocations; revenue absent from the Admin's dashboard
  payload; aged debtors, statements, VAT summary; client sees only sent/issued documents and can accept once.
- Not tested: the real database, RLS on the hosted project, storage uploads, email delivery, browser flows signed in.

## Known limits
- The ZRA QR on printed documents is a real, scannable QR drawn in the browser (`src/lib/finance/qr.ts`, `qrcode-generator`) from the payload ZRA returns (2026-12-17).
- **ZRA VSDC connector not built (blocked, 2026-12-17):** the request/response format of ZRA's VSDC (`saveSales` etc.) is not published in a form we could verify, and fiscalisation is a legal record, so it is not guessed. Needs ZRA's official VSDC API specification (issued when STGL registers for Smart Invoice) and a sandbox device. Until then keep `zra_enabled` off: with it on, issued invoices would wait in `zra_status = 'pending'` with nothing sending them. The database side (`record_zra_result`, `retry_zra`, fields on documents) is ready.
- Template-from-sample stores the uploaded sample and lets staff match it with layout settings; automatic reading of
  the sample is an assistant feature (Phase 6).
- Emails carry a summary, bank details and a link to view/print; no PDF attachment yet.
