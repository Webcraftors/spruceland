# Remaining build plan — 2026-12-16

Supersedes `mvp-build-plan-2026-12-15.md` as the active plan (that file stays as history). Authoritative
installed/tested status is still `backend-implementation/00-tracker.md` and `build-status.md`. Standing rules are
in `CLAUDE.md` (no hard deletes, function-only tables, never guess an existing function's contract, migrations
committed but not applied until the owner says the database is back).

This is a plan only. Nothing in it is built yet unless the "Where we are" section says so.

---

## 1. Where we are (audited from the code on 2026-12-16, commit `6514b9e`)

Every route's rendered component was read, and every remaining import of `src/data/*` was traced.

### Live (wired to real backend functions, not yet exercised against a running database)
| Area | Routes | Notes |
|---|---|---|
| Staff dashboard | `/dashboard` | `job_dashboard_summary`, `list_jobs` |
| Jobs + job cards | `/jobs`, `/jobs/$id`, `/jobcard/$id` (UUID ids) | Kanban/calendar/grid, revisions, drawn signature, client approval |
| Inventory + client store orders | `/inventory`, `/orders` | Stock movements, products, order lifecycle, `set_store_order_commercial` |
| Equipment & ZMA | `/equipment` | Register, compliance, schedule, verification, transfer |
| Client 360 | `/clients`, `/clients/$id` | Equipment, compliance, maintenance, breakdowns, jobs, sites, audit |
| Team, roles, permissions | `/team`, `/permissions` | Permission editing needs migration `0012` |
| Super Admin organizations | `/organizations`, `/organizations/$id` | Members, roles, sites, applications, configuration, departments, audit, equipment reference data |
| Audit trail | `/activity` + per-org tabs | Needs migration `0010` |
| Knowledge base | `/knowledge`, `/knowledge/$slug` | Needs migration `0011` + storage bucket |
| Settings | `/settings` | Branding, notification recipients, equipment reference data |
| Notifications, invitations | `/notifications`, `/invitations`, `/invite` | |
| Client portal | `/client`, `/client/{slug}`, `/client/app/*` | Home, tickets (via `report_breakdown`), schedule, profile, people |

### Still demo / mock, deliberately
| Item | Where | Status |
|---|---|---|
| Demo client session (no `userId`) | `src/repositories/portal-repo.ts` (localStorage), `src/data/portal.ts`, `src/data/technicians.ts` | Documented in `AGENTS.md`: demo tickets only for demo sessions. Real client accounts use `report_breakdown`. |
| Demo job card | `/jobcard/$id` when the id is not a UUID | Serves the demo session above. |
| `src/data/audit.ts` | type import only, used by `src/domain/ticket-audit.ts` | Type, not data on screen. |
| `src/data/clients.ts` | **no importers** | Orphaned. Delete in Phase 0. |

**Decision needed (Phase 0):** keep the demo client session for presentations, or remove it before the client
MVP demo so nothing on screen can be mistaken for live data. Recommended: keep it, but behind an explicit
"Demo mode" banner and a build flag that is off in production.

### "Coming soon" placeholders (not built)
- `/financials` — whole module.
- Client 360 → Commercial records panel (contracts, quotations, invoices, payments).

### Backend that exists with no screen yet / blocked
- Bulk equipment import (`create_equipment_import`, `get_equipment_import_preview`) — blocked: row format undocumented in this repo; read it from the running database first.
- Client portal configuration/activation (`get_client_portal_configuration`, `save_client_portal_configuration`) — installed per the tracker, not wired; contracts must be confirmed from the live schema (types snapshot predates them).
- Equipment photos/documents upload UI (`register_equipment_image`, `register_equipment_document` exist).
- Maintenance completion (separate from breakdown repair).

### Remaining hardcoded Yalelo special-casing (Epic 1 of the old plan)
`src/components/portal/ClientSignIn.tsx`, `src/components/brand/SplashHost.tsx` (app-flavor branding — acceptable
for the Yalelo APK), `src/server/leadership-policy.ts` (`YALELO_ADMIN_EMAIL_` prefix), `src/lib/notify/templates.ts`
(push app selection by organization). Replace with organization configuration once portal configuration is wired.

### Migrations committed, not applied
`0010_audit_and_department_reads`, `0011_knowledge_base`, `0012_set_role_permissions`. Apply order is in
`build-status.md`.

### What exists today that financials can build on
- `company_branding` already holds legal name, trading name, address, phone, email, website, **registration
  number and tax number** (TPIN) — the header for every quote/invoice.
- `products` has `selling_price`, `cost_price`, `currency`; `store_orders` has `subtotal`, `currency`,
  `quotation_reference`, `invoice_reference`, `purchase_order_reference` and `payment_status`
  (`unpaid/invoiced/partially_paid/paid/waived`). These are free-text references today, not real documents.
- `jobs` / `job_cards` record work done but carry **no labour, parts or pricing** fields.
- No permission keys for finance exist yet (`finance.*` would be new).

---

## 2. Financials — what "STGL standard" must mean

STGL is in Zambia, so the hard legal standard is **ZRA Smart Invoice**, not just a nice template:
- Every VAT-registered supplier must issue invoices through ZRA Smart Invoice; penalties since 1 Oct 2024, and
  since 1 Jan 2025 a buyer can only claim input VAT on Smart Invoice invoices. Since 19 Dec 2025 it also applies
  for income tax to every business unless exempted.
- Integration is through ZRA's **VSDC** (Virtual Sales Data Controller): a service the taxpayer runs on its own
  server, called over a REST/JSON API (sales are posted to `trnsSales/saveSales`), with a sandbox before
  production. Each invoice comes back with a fiscal signature, a ZRA receipt number and a QR code that must be
  printed on it.
- B2B invoices must show the buyer's name, address and TPIN. Credit and debit notes must reference the original
  invoice's ZRA receipt number.
- Standard VAT rate is 16% — **to confirm with STGL's accountant**, along with any zero-rated/exempt lines.

Consequences for the design:
1. A tax invoice is **final once issued**: no edits, corrections only by credit/debit note (fits our append-only rule).
2. Quotes and pro-formas are not fiscal documents and can be drafted/revised freely.
3. VSDC integration is a **server-side** call from a TanStack server route (same pattern as `src/routes/api/public/*`),
   never from the browser, and needs STGL's ZRA device/branch registration. Until STGL is registered, invoices are
   numbered internally and flagged "not yet fiscalised".

Is STGL VAT-registered, and is it already issuing Smart Invoices from another system (e.g. Sage)? That decides
whether we integrate VSDC ourselves or export to their existing system. **Owner question.**

---

## 3. Sage-style features — pick list

Grouped by priority. MVP column is my recommendation; the owner picks.

### A. Sales documents (core)
| # | Feature | What it does | Recommend |
|---|---|---|---|
| A1 | Quotations | Draft, revise, send PDF/email, accept/decline, expiry date | **MVP** |
| A2 | Quote → invoice conversion | One click, copies lines; quote locked once converted | **MVP** |
| A3 | Pro-forma invoice | Pre-payment request, non-fiscal | **MVP** |
| A4 | Tax invoices | Numbered, VAT per line, STGL header + TPINs, final once issued | **MVP** |
| A5 | Credit notes | Full/partial reversal referencing the original invoice | **MVP** |
| A6 | Debit notes | Additional charge against an invoice | MVP-lite |
| A7 | Job → invoice | Bill a completed job card (callout, labour hours, parts used from stock) | **MVP** — this is STGL's main revenue flow |
| A8 | Store order → invoice | Replace the free-text `invoice_reference` with a real linked invoice | **MVP** |
| A9 | Delivery notes | Goods dispatched, signed on receipt | Later |
| A10 | Recurring invoices | Monthly service/maintenance contracts billed automatically | Phase 2 |
| A11 | Document templates & branding | Logo, bank details, terms, footer per company | **MVP** |
| A12 | Email documents to client contacts | Via existing Resend sender, PDF attached | **MVP** |
| A13 | Client portal view | Clients see/download their quotes, invoices, statements; accept quotes online | **MVP** |

### B. Receivables (money in)
| # | Feature | Recommend |
|---|---|---|
| B1 | Record payments (cash, bank transfer, mobile money, cheque) and allocate to invoices | **MVP** |
| B2 | Part payments and overpayments / unallocated credit | **MVP** |
| B3 | Customer statements (period, opening balance, ageing) | **MVP** |
| B4 | Aged debtors report (current/30/60/90/120+) | **MVP** |
| B5 | Automatic payment reminders (Sage "Debtors Manager") | Phase 2 |
| B6 | Credit limits and account-on-hold per client | Phase 2 |
| B7 | Customer price lists / contract rates per client | Phase 2 |
| B8 | Online card / mobile-money payment links | Later |

### C. Payables and costs (money out)
| # | Feature | Recommend |
|---|---|---|
| C1 | Suppliers register | Phase 2 |
| C2 | Purchase orders → goods received (updates stock) | Phase 2 |
| C3 | Supplier invoices and payments, aged creditors | Phase 2 |
| C4 | Expense capture with receipt photo (technician fuel, travel) | Phase 2 |
| C5 | Mileage claims per office | Phase 2 (needs the rate per km) |

### D. Tax and compliance
| # | Feature | Recommend |
|---|---|---|
| D1 | VAT codes (standard 16%, zero-rated, exempt) per line | **MVP** |
| D2 | ZRA Smart Invoice / VSDC fiscalisation, QR on PDF | **MVP if STGL invoices from this app**; otherwise export |
| D3 | VAT summary report for returns | **MVP** |
| D4 | Withholding tax on receipts | Ask accountant |

### E. Accounting core
| # | Feature | Recommend |
|---|---|---|
| E1 | Chart of accounts + double-entry journal behind every document | Later — only if this replaces Sage; otherwise export |
| E2 | Bank accounts, bank reconciliation, bank import | Later |
| E3 | Profit & loss, balance sheet, trial balance | Later (needs E1) |
| E4 | Export to Sage / CSV (invoices, payments, customers) | **MVP** — lets STGL keep their books in Sage |
| E5 | Multi-currency (ZMW + USD) with exchange rate per document | **MVP-lite**: currency per document, no revaluation |
| E6 | Budgets | Later |
| E7 | Analysis codes / project costing per client, site or job | Phase 2 |
| E8 | Fixed assets and depreciation | Later |
| E9 | Period close / lock dates | Phase 2 |

### F. Stock (already partly built)
| # | Feature | Recommend |
|---|---|---|
| F1 | Cost of sales on parts used in jobs | Phase 2 |
| F2 | Stock valuation report | Phase 2 |

### G. Reporting dashboard (`/financials`)
Invoiced vs collected this month, outstanding debtors, overdue list, top clients by revenue, quote win rate,
revenue by service type (repair, calibration, ZMA verification, parts). All computed from real documents —
nothing on this page until documents exist.

**Recommended MVP set:** A1–A5, A7, A8, A11–A13, B1–B4, D1, D3, E4, E5-lite, G, plus D2 if STGL will invoice
from this app. That covers "quote → job → invoice → payment → statement" end to end.

---

## 4. Financials data model (new migrations, design only)

New tables, all RLS on, no table grants, function-only, audited, nothing hard-deleted:
- `finance_settings` (per organization): default currency, VAT registration, default payment terms, bank details,
  document footers/terms, numbering prefixes, ZRA branch/device ids.
- `tax_codes`: code, rate, label (STD 16%, ZERO, EXEMPT), active flag.
- `price_items`: service catalogue (callout fee, labour hour, calibration, ZMA verification) alongside existing `products`.
- `sales_documents`: one table for quote / proforma / invoice / credit_note / debit_note with `document_type`,
  `number` (gapless per type per year), client organization + location, currency, exchange rate, status,
  issue/due/expiry dates, totals, links (`source_quote_id`, `job_id`, `store_order_id`, `original_invoice_id`),
  ZRA fields (receipt number, fiscal signature, QR payload, fiscalised_at).
- `sales_document_revisions`: append-only snapshot of every quote revision; invoices get exactly one.
- `sales_document_lines`: item/product, description, qty, unit price, discount, tax code, line totals.
- `payments` + `payment_allocations`: method, reference, amount, currency, allocated to one or many invoices.
- `document_number_sequences`: gapless numbering per org/type/year with row locks.

Functions (pattern as `0010`–`0012`): `save_quote_draft`, `issue_quote`, `accept_quote` (staff or client),
`convert_quote_to_invoice`, `create_invoice_from_job`, `create_invoice_from_order`, `issue_invoice` (locks it),
`create_credit_note`, `record_payment`, `allocate_payment`, `void_draft` (drafts only — issued documents are never
removed), `list_sales_documents`, `get_sales_document`, `get_client_statement`, `get_aged_debtors`,
`get_vat_summary`, `get_finance_dashboard`. New permissions: `finance.view`, `finance.manage`, `finance.issue`,
`finance.payments`, `finance.settings`; clients get read-only access to their own documents through the client
portal functions.

PDFs: render with the existing print-page approach (`/jobcard/$id` "Print / Save as PDF") for the MVP; server-side
PDF for email attachments.

---

## 5. Build phases (in order)

Each phase ends with: `bun run lint`, `bun run build` (+ technician/yalelo), `bunx vitest run`, docs updated
(`build-status.md`, tracker, this file), commit + push to `main`. "Done" before the database resumes means
type-checked, built, unit-tested and checked against a mocked network — never "tested live".

### Phase 0 — Clean-up and consistency (small, first)
- Delete orphaned `src/data/clients.ts`.
- Decide demo client session: banner + production-off build flag (recommended) or remove.
- Mark stale early-phase docs (`architecture.md`, `domain-model.md`, `access-matrix.md`, `backend-contract.md`,
  `docs/README.md`) as historical at the top, pointing to the tracker.
- Point `CLAUDE.md` and `roadmap.md` at this plan (done with this commit).

### Phase 1 — Financials foundation (needs owner answers from section 7)
- Migration `0013_finance_foundation.sql`: settings, tax codes, price items, numbering, permissions.
- Finance settings screen (Settings → Finance) and service catalogue.

### Phase 2 — Quotes, invoices, credit notes
- Migration `0014_sales_documents.sql`.
- `/financials/quotes`, `/financials/invoices`, `/financials/credit-notes`; document editor with lines, VAT,
  totals; print/PDF in STGL format; email via Resend.
- Job → invoice from a completed job card; store order → invoice (replace free-text references).
- Unit tests for totals, VAT rounding, numbering and status transitions (pure TS helpers, like `ticket-workflow`).

### Phase 3 — Payments, statements, reports
- Migration `0015_payments.sql`; record/allocate payments; statements; aged debtors; VAT summary; finance dashboard
  replacing the "Coming soon" page; Client 360 Commercial tab; client portal "Invoices & quotes" page with quote
  acceptance.
- CSV/Sage export.

### Phase 4 — ZRA Smart Invoice (if chosen)
- Server route calling STGL's VSDC; fiscalise on issue; store receipt number/signature/QR; QR on PDF; credit notes
  reference the original receipt number. Built against ZRA's published API spec and sandbox; cannot be accepted
  until STGL's VSDC is registered and running.

### Phase 5 — Finish non-financial gaps
- Equipment photo/document upload UI on existing functions.
- Maintenance completion workflow.
- Portal configuration/activation screen; remove Yalelo special-casing in favour of org configuration.
- Bulk equipment import — **only after** the row format is read from the running database.
- Calendar automation stays off until CAL-D5-C3 is validated and approved.

### Phase 6 — Database resume, migration to Supabase, three environments (when credits are added)
1. Resume Lovable Cloud; remove the temporary agent test account's elevated access.
2. Take a full schema + data backup (`pg_dump`) — the migration history before Stage 3 was applied manually, so
   capture a true baseline.
3. Apply `0010`→latest on the current database; regenerate `src/integrations/supabase/types.ts`; confirm the
   flagged unknowns (`get_equipment_configuration` keys, null-id creates, import row format, portal config contracts).
4. Run the queued real-account acceptance list.
5. Create Supabase **dev**, **staging**, **prod** projects; restore the baseline schema into each (data only into
   prod); recreate storage buckets + policies, cron jobs, auth settings (redirect URLs, email templates) and
   secrets (Resend, OneSignal, ZRA) per environment.
6. Point each deployment at its own project via environment variables (no secrets in `VITE_*`); promote
   migrations dev → staging → prod.
7. Cut production over from Lovable Cloud (auth users migrate with the data dump; plan a short freeze window).

### Phase 7 — Production acceptance (Stage 8)
Security/RLS matrix per portal, phone/tablet/desktop review, real-device APK + push, client demo script, release approval.

---

## 6. Things that cannot be finished without the live database
Sign-in, every save, RLS denial checks, email/push delivery, VSDC fiscalisation, bulk import, portal configuration
wiring, and every "tested" claim. Everything else in phases 0–5 can be built now.

## 7. Owner questions (blocking Phase 1)
1. Pick from the Sage list in section 3 (or accept the recommended MVP set).
2. Is STGL VAT-registered, and does it already issue ZRA Smart Invoices from another system (Sage)? Should this
   app fiscalise invoices itself, or export to that system?
3. A sample of STGL's current quote and invoice (PDF/photo) so the layout, numbering and terms match.
4. Numbering format (e.g. `QT-2026-0001`, `INV-2026-0001`), payment terms (e.g. 30 days), bank details, currencies (ZMW only, or ZMW + USD).
5. Standard price list: callout fee, labour rate, calibration, ZMA verification, travel/mileage rate.
6. Who can issue invoices and record payments (roles).
7. Still open from the old plan: STGL job-card particulars, HR/ERP scope for MVP, Yalelo Firebase file.
