# Remaining build plan — 2026-12-16

Supersedes `mvp-build-plan-2026-12-15.md` as the active plan (that file stays as history). Authoritative
installed/tested status is still `backend-implementation/00-tracker.md` and `build-status.md`. Standing rules are
in `CLAUDE.md` (no hard deletes, function-only tables, never guess an existing function's contract, migrations
committed but not applied until the owner says the database is back).

**Approved by the owner on 2026-12-17**, including the recommended Sage pick list, with four additions folded in below:
everything configurable rather than hardcoded (section 4), two-way Sage sync (section 6), a revenue-visibility
permission scope (section 5) and a context-aware AI assistant in every portal (section 7). Nothing in this plan is
built yet unless the "Where we are" section says so.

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
| Team, roles, permissions | `/team`, `/permissions` | Permission editing uses the live function; `0012` withdrawn |
| Super Admin organizations | `/organizations`, `/organizations/$id` | Members, roles, sites, applications, configuration, departments, audit, equipment reference data |
| Audit trail | `/activity` + per-org tabs | Needs migration `0010` |
| Knowledge base | `/knowledge`, `/knowledge/$slug` | Needs migration `0011` + storage bucket |
| Settings | `/settings` | Branding, notification recipients, equipment reference data |
| Notifications, invitations | `/notifications`, `/invitations`, `/invite` | |
| Client portal | `/client`, `/client/{slug}`, `/client/app/*` | Home, tickets (via `report_breakdown`), schedule, profile, people |

### Demo / mock data
Correction (2026-12-17): the first audit said a "demo client session" was still reachable. It is not — client
sessions only come from `resolveClientSession` (real sign-in). The last demo surface was the non-UUID branch of
`/jobcard/$id`, reading localStorage tickets that nothing created any more; **removed in Phase 0**. What remains in
`src/data/{portal,clients,technicians,audit}.ts` and `ticketsRepo` in `portal-repo.ts` is used only by unit tests
(ticket workflow and audit rules), never by a screen.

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
`0010`, `0011`, `0013`–`0017`, `0019`–`0024` (`0018` belongs to PR 1; `0012` is withdrawn, the live database already
has that function). Order and checks: [15-security-hardening.md](backend-implementation/15-security-hardening.md).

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
| C1 | Suppliers register | **Built 2026-12-17** (0020, not applied; see backend-implementation/14-purchasing.md) |
| C2 | Purchase orders → goods received (updates stock) | **Built 2026-12-17** (0020, not applied; see backend-implementation/14-purchasing.md) |
| C3 | Supplier invoices and payments, aged creditors | **Built 2026-12-17** (0020, not applied; see backend-implementation/14-purchasing.md) |
| C4 | Expense capture with receipt photo (technician fuel, travel) | **Built 2026-12-17** (0020, not applied; see backend-implementation/14-purchasing.md) |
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

**Agreed MVP set (owner, 2026-12-17):** A1–A5, A7, A8, A11–A13, B1–B4, D1, D3, E4, E5-lite, G. D2 (ZRA Smart
Invoice) is built but **switched off by configuration** until STGL confirms its VAT status. Sage sync (section 6) is
added on top.

---

## 4. Configurable, not hardcoded

Owner rule: anything a business could reasonably change must be a setting, not code. Every item below is stored per
organization, edited in **Settings → Finance** (STGL) or from Super Admin for any organization, audited on change,
and read by the server functions — the UI never decides tax or numbering itself.

| Setting | Detail |
|---|---|
| VAT registration | On/off. Off = no VAT lines, documents titled "Invoice" not "Tax invoice", ZRA disabled. On = TPIN required, VAT lines shown. |
| Tax codes | Add/rename/retire codes and rates (e.g. STD 16%, ZERO, EXEMPT). Rate changes take an effective date; issued documents keep the rate they were issued with. |
| ZRA Smart Invoice | On/off, VSDC URL, branch id, device serial. Off by default. |
| Document numbering | Per document type: prefix, pattern (`{PREFIX}-{YYYY}-{SEQ:4}`), **starting number** (so STGL can continue from its current invoice/receipt numbers), yearly or never reset. Gapless. |
| Currencies | Base currency, enabled currencies, exchange rate per document (manual entry for MVP). |
| Bank accounts | Several accounts (bank, branch, account no., SWIFT, mobile-money number), choose which print on which document/currency. |
| Payment terms | Named terms (e.g. 30 days, on receipt), default per client. |
| Quote validity | Default expiry days. |
| Service catalogue | Callout fee, labour rate, calibration, ZMA verification, travel/mileage rate — all price items, editable, per currency. |
| Document templates | See below. |
| Terms & footers | Per document type. |
| Payment methods | Cash, bank transfer, mobile money, cheque, card — list editable. |
| Approval thresholds | Optional: quotes/invoices above an amount need a second approver. |
| Reminders (phase 2) | Days before/after due date. |

### Document templates from an uploaded sample
The owner can upload STGL's current quote, invoice or receipt (PDF or photo) in Settings → Finance → Templates:
1. The file is stored privately and shown beside a live preview.
2. The AI assistant (section 7) reads the sample and proposes a template: logo position, colours, which header
   fields appear and where, table columns, totals block, bank-details block, footer text. The owner adjusts and saves.
3. A template is a structured layout (sections, fields, colours, fonts), not a copy of the PDF, so every document
   renders consistently, prints cleanly and can carry the ZRA QR code when that is on.
Exact pixel-for-pixel reproduction of an arbitrary PDF is not promised; matching its structure, branding and wording is.

---

## 5. Permissions: who sees what

New permission keys (assigned to roles with the existing Permissions screen and `set_role_permissions`):

| Key | Allows |
|---|---|
| `finance.documents.view` | See quotes, invoices, credit notes, payments (individual documents and their amounts). |
| `finance.documents.manage` | Create and edit drafts, send quotes. |
| `finance.documents.issue` | Issue invoices and credit notes (final, numbered). |
| `finance.payments.record` | Record and allocate payments. |
| `finance.revenue.view` | **Company-wide totals**: finance dashboard, revenue, aged debtors, statements across clients, VAT summary, exports. |
| `finance.settings.manage` | Section 4 settings, templates, Sage connection. |
| `jobs.completed.view` | Completed jobs and job cards (for billing) without job-management rights. |

Suggested default roles (editable):
- **Accountant** — everything above: creates, sends and issues quotes and invoices, records payments, sees completed jobs and all revenue.
- **Admin** — `documents.view/manage/issue`, `payments.record`, `jobs.completed.view`; **no** `revenue.view`, so no
  dashboard, totals or reports.
- **Owner / Super Admin** — everything.
- **Technician** — none.
- **Client users** — only their own organization's documents, through client-portal functions.

Enforced in the SQL functions, not just by hiding screens. Note: someone who prepares an invoice necessarily sees that
invoice's amount; `revenue.view` hides the *aggregates*.

---

## 6. Sage integration (two-way sync)

Which Sage product STGL uses decides how this connects — **owner question**:
- **Sage Business Cloud Accounting (South Africa region)**: has a REST API (Sage documents the SA/ZA version as its
  regional v2 API, separate from the v3.1 API used in UK/IE/CA). We connect with OAuth from Settings → Integrations.
- **Sage 50 / Pastel Partner (desktop)**: no public REST API; Sage integrates it through its SDK on the Windows machine
  where it runs. That needs a small sync agent installed on STGL's Sage PC, calling our server. More work and more
  moving parts.
- **Any Sage product**: CSV export/import (E4) always works as the fallback.

Design (same for any connector):
- A connector interface (`push`, `pull`, `map`) with one implementation per Sage product, in a server route; Sage
  credentials stored as server secrets / encrypted settings, never in the browser.
- **What syncs**: customers ⇄ client organizations, items ⇄ price items/products, invoices and credit notes → Sage,
  payments ⇄ both ways, tax codes mapped.
- **Who wins** (configurable per entity): the app is master for quotes/invoices it issued; Sage is master for
  payments entered in Sage and for its chart of accounts.
- Sync log table: every record pushed/pulled, its Sage id, status and error, retry button; scheduled sync via the
  existing cron route plus "Sync now".
- Duplicate protection by stored external ids; nothing in Sage is deleted from our side.

Cannot be tested without STGL's Sage account (sandbox or live) and the running database.

---

## 7. Context-aware AI assistant (all portals)

### What it does
A side panel available on every screen in the staff console, client portal, Super Admin and the two mobile apps.
It can:
- **Read automatically**: the page the user is on and the record open (job, client, equipment, invoice), lists the
  user can already see, knowledge-base articles, and any file the user attaches (PDF, image, spreadsheet).
- **Explain how to use the app**: answers from the knowledge base plus a user guide we write for each screen.
- **Do things, only after asking**: create a breakdown, draft a quote, assign a job, record a payment, update a
  client, etc. It shows a confirmation card ("Create quote QT-… for Yalelo, 3 lines, ZMW 4,200 — Confirm / Cancel")
  and acts only when the user presses Confirm. No exceptions, including archive/suspend.

### How it stays inside each user's permissions
- The assistant runs on our server (a TanStack server route, like `src/routes/api/public/*`), with the **signed-in
  user's own session**. Every tool it uses is one of the existing permission-checked SQL functions, called as that
  user. So it can never see or change more than the user could by clicking — a client sees only their organization,
  an Admin without `finance.revenue.view` gets no revenue totals.
- Tools come from one registry, each marked `read` or `write`. Read tools run immediately; write tools return a
  proposed action to the UI and run only after confirmation, re-checked server-side at that moment.
- Every action taken through the assistant lands in the audit trail marked "via assistant", with who confirmed it.
- Text inside records and uploaded files is treated as data, never as instructions to the assistant; combined with
  confirm-before-write, a malicious document cannot make it change anything on its own.

### Technical choices
- Model: **Claude Opus 5.5** (`claude-opus-5-5`) through the Anthropic API, streaming replies, with Anthropic's
  server-side fallback model enabled so a declined request is retried instead of failing. Model, monthly spend cap
  and on/off are settings (per organization, and per role).
- We run the tool loop ourselves on the Messages API (not Anthropic's hosted Managed Agents), because every tool must
  run inside our server with the user's session and every write needs a confirmation step in our UI.
- Page context: each route registers what it shows (route name, record type and id) so the assistant knows "this
  page" without scraping the screen.
- Conversations stored in new tables (`assistant_conversations`, `assistant_messages`, `assistant_actions`), private
  to the user; retention period configurable; attachments in a private storage bucket.
- Needs an `ANTHROPIC_API_KEY` server secret per environment. Usage is billed per use by Anthropic; the spend cap
  setting limits it.

### Rollout
1. Read-only + how-to help, staff console. 2. Confirmed writes for jobs, breakdowns, clients. 3. Finance tools
(draft quote/invoice, record payment) and template-from-sample. 4. Client portal and mobile apps.
Each step ships behind its own setting.

---

## 8. Financials data model (new migrations, design only)

New tables, all RLS on, no table grants, function-only, audited, nothing hard-deleted:
- `finance_settings` (per organization): everything in section 4.
- `tax_codes` (+ effective-dated rates), `bank_accounts`, `payment_terms`, `payment_methods`.
- `price_items`: service catalogue alongside existing `products`.
- `document_templates` (+ uploaded sample file reference).
- `document_number_sequences`: gapless numbering per org/type/period with row locks, configurable pattern and start.
- `sales_documents`: quote / proforma / invoice / credit_note / debit_note with `document_type`, `number`, client
  organization + location, currency, exchange rate, status, issue/due/expiry dates, totals, links
  (`source_quote_id`, `job_id`, `store_order_id`, `original_invoice_id`), ZRA fields (receipt number, fiscal
  signature, QR payload, fiscalised_at), template used.
- `sales_document_revisions` (append-only), `sales_document_lines`.
- `payments` + `payment_allocations`.
- `integration_connections`, `integration_sync_log`, `external_ids` (Sage mapping).

Functions follow `0010`–`0012` conventions: `save_quote_draft`, `issue_quote`, `accept_quote` (staff or client),
`convert_quote_to_invoice`, `create_invoice_from_job`, `create_invoice_from_order`, `issue_invoice`,
`create_credit_note`, `record_payment`, `allocate_payment`, `void_draft` (drafts only), `list_sales_documents`,
`get_sales_document`, `get_client_statement`, `get_aged_debtors`, `get_vat_summary`, `get_finance_dashboard`, plus
settings save/read functions. Aggregate functions require `finance.revenue.view`.

---

## 9. Build phases (in order)

Each phase ends with: `bun run lint`, `bun run build` (+ technician/yalelo), `bunx vitest run`, docs updated
(`build-status.md`, tracker, this file), commit + push to `main`. "Done" before the database resumes means
type-checked, built, unit-tested and checked against a mocked network — never "tested live".

### Phase 0 — Clean-up and consistency — **done 2026-12-17**
- Removed the last demo screen path (`/jobcard/<non-uuid>`) and the unused demo seeding in `portal-repo.ts`.
- Marked the five early-phase docs as historical with a pointer to the tracker and this plan.

### Phase 1 — Finance foundation and settings — **built 2026-12-17 (stub-tested, not applied)**
- Migration `0013_finance_foundation.sql`: section 4 settings, tax codes, bank accounts, terms, price items,
  numbering, templates, section 5 permission keys.
- Settings → Finance screens; default Accountant/Admin role templates.

### Phase 2 — Quotes, invoices, credit notes — **built 2026-12-17 (stub-tested, not applied)**
- Migration `0014_sales_documents.sql`; quote/invoice/credit-note screens; editor with lines, VAT, totals;
  template-based print/PDF; email via Resend; job → invoice; store order → invoice.
- Unit tests for totals, VAT rounding, numbering patterns and status transitions.

### Phase 3 — Payments, statements, reports — **built 2026-12-17 (stub-tested, not applied)**
Record: `docs/backend-implementation/10-financials.md`. Actual migration files: `0013_finance_foundation.sql`,
`0014_sales_documents_and_payments.sql` (documents and payments together), `0015_finance_reports.sql`.
- Migration `0015_payments.sql`; payments and allocation; statements; aged debtors; VAT summary; finance dashboard
  (revenue-gated); Client 360 Commercial tab; client portal "Invoices & quotes" with online quote acceptance; CSV export.

### Phase 4 — AI assistant, stage 1–2 — **built 2026-12-17 (stub-tested, not applied; needs ANTHROPIC_API_KEY)**
- Built: `0016_assistant.sql`, tool registry, server route, panel in staff/Super Admin/client portals (client read-only), settings card. Record: `docs/backend-implementation/11-assistant.md`.
- **Updated 2026-12-31:** read-only for everyone until the security standard is approved; safeguards in `0021_assistant_safeguards.sql`.
- Migration `0016_assistant.sql`; server route with tool registry over existing functions; side panel in staff
  console; page context; attachments; confirm-before-write cards; audit tagging.

### Phase 5 — Sage sync — **built 2026-12-17 (stub-tested, not applied; needs Sage credentials; Pastel agent program not built)**
- Built: `0017_integrations.sql`, Business Cloud connector (`/api/public/sage`), Pastel agent endpoint (`/api/public/sage-agent`), Financials → Sage screen, CSV export, automatic sync (`0019_integration_schedule.sql`, `/api/public/cron/sage-sync`). Record: `docs/backend-implementation/12-sage-sync.md`; setup: `docs/integrations/sage-sync.md`.
- Migration `0017_integrations.sql`; connector for STGL's Sage product (after the owner confirms which); mapping,
  sync log, scheduled + manual sync.

### Phase 6 — Assistant stage 3–4 and ZRA — **partly built 2026-12-17**
- Built: finance tools and template-from-sample in the assistant (Phase 4 tools; prompt now points to them); client portal assistant (read-only); scannable ZRA QR on printed documents. Mobile apps get the assistant through the same web build.
- **Blocked:** ZRA VSDC connector — needs ZRA's official VSDC API specification and a sandbox device (not guessed; see `backend-implementation/10-financials.md`).
- Finance tools and template-from-sample in the assistant; client portal + mobile assistant.
- ZRA Smart Invoice connector (built, off by setting until STGL confirms VAT registration and a VSDC).

### Phase 7 — Finish non-financial gaps — **built 2026-12-17 (frontend only, no new migration; not live-tested)**
- Built: equipment photos/documents (Equipment & ZMA → Photos & documents, on 0001's documented functions);
  maintenance completion via a service job raised from the calendar (`create_job` with the occurrence) and finished
  with the signed job card; Client 360 → Portal (sign-in address, settings, activation switch read by shape);
  push no longer finds the client app's company by the name "Yalelo".
- Still open: closing the calendar occurrence itself when the job closes (`record_equipment_service` details format
  undocumented, and calendar writes are held until CAL-D5-C3); portal configuration save uses guessed parameter
  names until the live signature is confirmed; equipment gallery images (`register_equipment_image`, return shape
  undocumented) not wired; bulk import still blocked; `YALELO_ADMIN_EMAIL_` bootstrap secret kept.
- Equipment photo/document upload UI; maintenance completion; portal configuration/activation screen and removal of
  Yalelo special-casing; bulk import only after its row format is read from the running database; calendar
  automation stays off until CAL-D5-C3 is validated and approved.

### Added 2026-12-31 — Help Centre and Support
- Part 1, guides: **built 2026-12-31** (frontend only, not live-tested). Record: `backend-implementation/15-help-centre.md`.
- Part 2, support tickets: **built 2026-12-31** (stub-tested, 0024 not applied). Record: `backend-implementation/16-help-and-support.md`.

### Security hardening — **built 2026-12-31 (stub-tested, not applied)**
Migrations 0022 and 0023 and the server fixes; record `docs/backend-implementation/15-security-hardening.md`. In Phase 8,
apply them after 0020/0021, repeat the attack tests per role, and turn on the second sign-in code.

### Phase 8 — Database resume, migration to Supabase, three environments (when credits are added)
1. Resume Lovable Cloud; remove the temporary agent test account's elevated access.
2. Full schema + data backup (`pg_dump`) as the true baseline.
3. Apply `0010`→latest; regenerate `src/integrations/supabase/types.ts`; confirm the flagged unknowns.
4. Run the queued real-account acceptance list.
5. Create Supabase dev, staging and prod projects; restore the baseline into each (data only into prod); recreate
   storage buckets + policies, cron, auth settings and secrets (Resend, OneSignal, Anthropic, Sage, ZRA) per environment.
6. Point each deployment at its own project via environment variables (no secrets in `VITE_*`); promote migrations
   dev → staging → prod.
7. Cut production over from Lovable Cloud with a short freeze window.

### Phase 9 — Production acceptance (Stage 8)
Security/RLS matrix per portal (including the assistant's permission boundaries), phone/tablet/desktop review,
real-device APK + push, client demo script, release approval.

---

## 10. Things that cannot be finished without the live database (or outside accounts)
Sign-in, every save, RLS checks, email/push, bulk import, portal configuration wiring, and every "tested" claim.
Also needs outside accounts: the assistant (Anthropic API key), Sage sync (STGL's Sage login), ZRA (registered VSDC).

## 11. Owner questions
Answered 2026-12-17: plan approved; Sage pick list approved; VAT status unknown → configurable; templates from an
uploaded sample; numbering, bank details and currency configurable; Accountant sees completed jobs + financials,
Admins can issue but not see company revenue.

Answered 2026-12-17 (second round): support **both** Sage Business Cloud and Sage 50 / Pastel; the Accountant **can
create and send** quotes and invoices; **only revenue aggregates are hidden** from Admins; build the assistant and the
owner adds the Anthropic API key later; the platform is developed by **AfriTech Systems Limited**; clients get the
assistant **read-only from day one** (help with setup and how to use the app).

Previously open (now answered):
1. Which Sage product does STGL use: Sage Business Cloud Accounting (online) or Sage 50 / Pastel (desktop)? And may we
   have a Sage sandbox or test company to build against?
2. Should the Accountant also be able to create and send quotes/invoices, or view only?
3. Should Admins see the amounts of individual invoices/payments (they must, to prepare them), with only company-wide
   totals hidden? (Recommended: yes.)
4. AI assistant budget: OK to use Claude Opus 5.5 with a monthly spend cap you set, and who holds the Anthropic API account?
5. AI assistant for clients: same as staff (read + confirmed changes on their own data), or read/how-to only at first?
6. Still open from before: STGL job-card particulars, HR/ERP scope for MVP, Yalelo Firebase file.
