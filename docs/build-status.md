# Spruceland IQ — Build status and remaining work

## Current status — December 2, 2026
- The authoritative installed/tested/pending record is the [eight-stage tracker](backend-implementation/00-tracker.md); the sections below are the earlier November 25 build snapshot, not current acceptance claims.
- Shared staff/client maintenance calendar installed against existing permission-scoped functions; regression suite 49/49 passed. Owner-reported CAL-D5-C2 passed 20/20; CAL-D5-C3 functional/concurrency checks remain pending.
- Calendar automation settings are disabled and the daily calendar schedule is inactive; neither was changed.
- Authorized portal/department and physical APK calendar acceptance remain pending. See [calendar checkpoint and test checklist](backend-implementation/08-calendar-ui-checkpoint.md).

## Update — December 9, 2026
- Separate sign-in addresses installed and browser-checked: `/client`, `/stgl`, `/super-admin`; the main address opens Client sign-in. Unit suite 59/59.
- Live notification inbox, company details form and drawn digital signature installed; saves checked as dry runs only.
- **Blocker:** the hosted database is paused because the workspace has no Cloud credits. Sign-in, data and email delivery do not work until credits are added and the database is resumed. Temporary test-account access removal is waiting on this.

## Update — December 11, 2026
- Installed without database changes: dedicated company sign-in addresses `/client/{slug}` (no company list, invitation-only, no fixed Yalelo branding on the web) and move-equipment-between-sites on Equipment & ZMA (existing `transfer_equipment`).
- Tested: unit suite and signed-out browser checks only. Not tested: anything signed in — the hosted database is still paused (Cloud credits required).
- Still waiting on the database: per-company branding/activation from portal configuration, temporary test-account access removal, Super Admin sign-out check, real company-details save, real signed job completion, live equipment move.
- Not built on purpose: bulk equipment import screen — the validated import function's row format is not documented in this repository and must be read from the running database first.

## Update — December 15, 2026
- Client home, reports, reporting, schedule and profile no longer substitute sample records or invented contacts for operational data.
- Workspace and welcome screen accept safe optional branding from the authenticated selected organization. Dedicated configuration/activation functions are still not connected; verified contracts and a running backend are needed.
- Report refresh failure shows a warning while preserving previously loaded reports; equipment has distinct loading, failure, retry and empty states.
- Verified: 73/73 unit tests, signed-out desktop/phone entrances, and an isolated **mocked-network** workspace/navigation/retry/sign-out dry run. Preview compilation OK. Not verified: real authorization, real saves or phone push.
- No database changes or automation activation. Remaining blockers and eight-stage status are in the authoritative tracker.

## Historical build snapshot — November 25, 2026

## How to build and download the APKs
1. Lovable → Project settings → Git → connect GitHub (creates the repo; syncs the `main` branch).
2. GitHub repo → **Actions** → "Android APKs" → **Run workflow** (also runs on every push to `main`).
3. When both jobs finish (~10 min), open the run → **Artifacts**: `spruceland-technician-apk`, `spruceland-yalelo-apk`. Each zip holds `app-debug.apk` (install directly) and, when signing secrets exist, `app-release.apk`.
4. Signed release needs GitHub repo secrets (Settings → Secrets → Actions): eight per-app secrets — `STGL_KEYSTORE_BASE64`, `STGL_KEYSTORE_PASSWORD`, `STGL_KEY_ALIAS`, `STGL_KEY_PASSWORD` (Technician) and `YALELO_KEYSTORE_BASE64`, `YALELO_KEYSTORE_PASSWORD`, `YALELO_KEY_ALIAS`, `YALELO_KEY_PASSWORD` (Yalelo). Missing secrets fail the build with a clear error. Lovable Cloud secrets are NOT visible to GitHub Actions.
5. Apps load the published site, so **publish in Lovable** before testing; later web publishes update the apps without a new APK.

## Verified in this build
- Capacitor 8 installed (core, android, app, splash-screen, CLI) + OneSignal plugin.
- `npx cap add android`, icon/splash generation (100 assets) and `cap sync` succeed; applicationId `com.sprucelandiq.yalelo` / `com.sprucelandiq.technician`; Firebase google-services applied.
- Not verified here: the Gradle compile itself (no Java in this workspace) — the GitHub run is the first real compile. Push on a real phone untested.

## Done
- Backend Stages 1–5 (tested), Resend email, OneSignal sender, 5-minute dispatcher, invitations.
- Real staff sign-in, reset password, staff route guard, splash + welcome pop-up, branding/icons.
- Live sections: Equipment & ZMA page (register, ZMA status, service schedule, record verification); Live jobs (pickup → complete, job card with paper/no signature); Live stock (add product, movements, publish); Live client orders (confirm → complete, cancel/reject).

## Left in steps 3–5
- Replace remaining demo boards/tables (Kanban, inventory table, orders, dashboard cards) with live data; remove demo data.
- Real client sign-in (store employees, HQ, Yalelo) and client tickets/store/ordering on live data.
- Equipment transfer, photos/documents upload, bulk Excel/CSV import, maintenance completion.
- Digital on-screen signature, job-card PDF on live data, "send prepared email" action, multiple product images.

## Step 6 — Dashboards, notifications, settings, Super Admin
- Live dashboard figures; live notification inbox (read/unread); editable alert/email recipients; scheduled service & ZMA expiry reminders; Platform Super Admin portal; "Coming soon" for payroll/deep financials.

## Step 7 — Acceptance and production
- End-to-end checks of every workflow and security rule; phone/tablet/desktop review; Dev/Staging/Prod setup, backups, final handover.

## Needed from the owner
- STGL job-card company details; team & staff email addresses; GitHub connection + Android signing secrets in GitHub; a real phone to test push.

## Update — December 16, 2026 (code audit + Super Admin, Team, Permissions now live)

Before building anything this session, the actual `component:` rendered by every `_app.*` and portal
route was read (not just doc claims, several of which had drifted). Corrected picture:

- **Already live, no change needed** (confirmed by reading the code, not just the docs): Dashboard
  (`job_dashboard_summary`/`list_jobs`), Jobs (Kanban/calendar/grid), Inventory, Orders, Equipment & ZMA,
  People & invitations, Settings' company branding block, the client portal screens. The September/November
  planning docs and the Dec 10 reconciliation doc both still listed "Dashboards" as demo — that was stale;
  it has been live since the Jobs/Inventory/Orders work landed.
- **Genuinely still demo at the start of this session**: Team, Permissions, Client 360 (clients list +
  detail), Knowledge base, Financials.
- **Missing outright, not just demo**: Super Admin had zero platform-level screens — signing in landed on
  the same STGL console reused, plus "People & invitations" when the account could invite. No cross-tenant
  organization view, no portal activation/configuration management existed anywhere.

Built this session, all against already-documented, already-typed database functions (no undocumented
contract was guessed — see `src/lib/live/org-admin.ts` for exactly which functions back each screen):

- **Team** (`/team`) — real member list, status (active/suspended), and role assignment, via
  `get_managed_members` / `set_member_status` / `set_member_roles` / `get_assignable_member_roles`.
- **Permissions** (`/permissions`) — real organization roles: list, create, rename, delete custom roles,
  and view each role's permission set, via `get_managed_roles` / `create_custom_role` /
  `update_custom_role` / `delete_custom_role` / `get_managed_role_permissions`. Attaching/detaching an
  individual permission on a role is **not** built — no documented function exposes that write yet, so it
  stays read-only rather than guessing one.
- **Super Admin → Organizations** (`/organizations`, new nav item shown only when `session.platformAdmin`
  is true) — platform-wide organization list (from `get_portal_access`, which already returns every
  organization for a platform admin), create-new-client-organization, and a per-organization detail page
  with tabs for Members and Roles (reusing the Team/Permissions components, now parameterized by
  organization id instead of hardcoded to STGL), Sites (`get_managed_locations` / `create_location` /
  `set_location_status`), Applications (`get_managed_organization_applications` /
  `set_organization_application_status`), and Configuration (`get_organization_configuration` /
  `set_organization_setting` / `reset_organization_setting`).

**Tested**: full TypeScript type-check clean (`bunx tsc --noEmit`), `vite build` clean for the default,
`technician` and `yalelo` modes, unit suite 73/73 unchanged. **Not tested**: anything that needs a live
call — the database is still paused, so none of the above has been exercised against real data, real
member/role rows, or real permission denial. Verify set_member_status/set_member_roles concurrency
(expected-value checks), set_organization_application_status concurrency, and that a non-platform-admin
account is actually refused by every new function server-side (the UI hides the nav item and the
`/organizations` route shows a restricted message, but that's the client-side half only) once the
database is back.

Still demo / not yet built: Knowledge base. See `docs/mvp-build-plan-2026-12-15.md` for the current order.

## Update — December 16, 2026 (continued): Client 360 and an honest Financials placeholder

- **Client 360** (`/clients`, `/clients/$id`) — replaced `src/data/clients.ts` with real client
  organizations (`get_portal_access` / `clientOrganizations()`). Detail page: Equipment & compliance
  (`list_equipment` / `list_equipment_compliance_status` / `list_equipment_maintenance_schedule`,
  actor=STGL + owner=this client), Breakdowns & jobs (`list_breakdowns` / `list_jobs` filtered by
  organization), Sites (reuses the `OrgLocations` component built for Super Admin). Commercial records
  (contracts/quotations/invoices/payments) stay an explicit "Coming soon" panel — no financial
  definitions yet, so no numbers are fabricated there either.
- **Financials** (`/financials`) — this page was presenting fully invented numbers
  (`src/data/financials.ts`: revenue, profit margin, MRR/ARR, mileage) as if they were real, in
  charts that looked exactly like the live screens elsewhere in the app. That's worse than showing
  nothing, so it's now an honest "Coming soon" panel naming exactly what's blocking it (see Epic 5 in
  the build plan) instead of a convincing fake dashboard.

Verified: `tsc --noEmit` clean, `vite build` clean (default/technician/yalelo), unit suite 73/73
unchanged. Not verified: live data (database still paused).

## Update — December 16, 2026 (continued): Super Admin CRUD, audit trail, knowledge base

Owner decisions taken this session: write the missing SQL rather than wait; archive/suspend rather
than hard-delete anywhere; knowledge base is STGL-internal with attachments and search.

**New SQL — committed, NOT applied (database still paused).** Apply both with the rest of the
pending work once it is resumed, then regenerate `src/integrations/supabase/types.ts`:
- `0010_audit_and_department_reads.sql` — `list_audit_logs` and `list_managed_departments`. Both
  tables already existed and were already being written to; neither had a read function, so the
  audit trail and department management had nothing to call.
- `0011_knowledge_base.sql` — `knowledge_articles` (+ append-only revisions), `knowledge_attachments`,
  `knowledge_corrections`, full-text search (tsvector + GIN), and the functions over them. Also
  needs a private `knowledge-attachments` storage bucket and the two storage policies at the foot
  of the file.

**Built, on already-documented functions:**
- Audit trail with before/after values, actor, IP and record-type filter — replaces the Activity
  page's browser-local feed, and appears as a tab on every organization and client.
- Departments (create, rename, re-parent, deactivate) and member portal-access / site / department
  assignment on the Team screen.
- Equipment reference data: categories, types, manufacturers, models, conditions, maintenance types,
  site types — reachable per-organization from Super Admin and for your own org from Settings.
- Notification settings: in-app/email/push per event with editable recipients (pending since Step 6).
- Equipment change requests: review, approve, reject with recorded reasons.
- Knowledge base: searchable articles with step-by-step bodies, private file attachments, append-only
  edit history, and a correction queue any staff member can flag into and managers resolve.

**Global search fixed**: the header search was querying the in-memory demo store and navigating to
ids that don't exist in the database — every result was a dead end. It now searches live jobs,
client organizations and inventory.

**Demo layer removed**: with the last real consumers gone, `src/lib/store.tsx`, `src/lib/scope.ts`,
`src/lib/export.ts`, the orphaned CRUD dialogs and `src/data/{jobs,inventory,notifications,financials,sops}.ts`
were deleted, and ~640 lines of dead demo code were stripped out of the jobs/inventory/orders routes
(each already rendered only its Live component). `src/data/{portal,technicians,clients,audit}.ts` and
`portal-repo` stay: they back the deliberate demo client session documented in AGENTS.md.

**Two things to confirm once the database runs** (both noted in code comments):
`get_equipment_configuration` returns an undocumented Json shape, so its sections are matched by row
shape and degrade gracefully; and `save_equipment_manufacturer` / `_model` / `_maintenance_type` take
a required id whose null-means-create reading is conventional but unverified — a wrong guess fails
loudly on the call rather than writing bad data.

**Role permission assignment** (`0012_set_role_permissions.sql`, also not applied): the last gap in
Super Admin CRUD — a role could be created but never given permissions, because no function exposed
that write. `set_role_permissions` only accepts permissions the caller is themselves allowed to
delegate (`can_delegate_permission`), refuses system and protected roles, takes an expected-value
check for concurrency, and records before/after sets in the audit log. The Permissions screen now
has an "Edit permissions" mode backed by it. This is also the route to letting specific technicians
edit knowledge-base articles: add a `knowledge.manage` permission and grant it to a role.

Verified: `tsc --noEmit` clean, `vite build` clean (default/technician/yalelo), unit suite 81/81
(8 new tests). Not verified: anything needing a live call.

### Apply order once the database is resumed
1. Remove the temporary agent test account's elevated access (blocked since 2026-12-09).
2. Superseded 2027-01-02: use the order in `backend-implementation/15-security-hardening.md`. `0012` is withdrawn.
3. Create the private `knowledge-attachments` storage bucket and the two policies at the foot of 0011.
4. Regenerate `src/integrations/supabase/types.ts` against the live schema.
5. Confirm the two flagged unknowns: `get_equipment_configuration`'s section keys, and whether
   `save_equipment_manufacturer` / `_model` / `_maintenance_type` accept a null id to create.
6. Then work the real-account acceptance list that has been queued since the pause.

## Update — December 16, 2026 (plan only)
New active plan: `docs/remaining-build-plan-2026-12-16.md` — code audit of live vs demo screens, the financials
module design (quotes, invoices, credit notes, payments, statements, ZRA Smart Invoice), a Sage feature pick list,
build phases, and the Supabase three-environment migration steps. No code or database changes.

## Update — December 17, 2026 (plan approved, no code changes)
Owner approved `docs/remaining-build-plan-2026-12-16.md` and the recommended Sage feature set. Added to the plan:
configurable finance settings and uploaded-sample document templates, revenue-visibility permissions
(`finance.revenue.view`), two-way Sage sync, and a context-aware AI assistant across all portals (reads freely,
asks before every change). Open owner questions are in section 11 of the plan.

## Update — December 17, 2026 (Phases 1–3: financials built; database still paused)
Detail and evidence: [10-financials.md](backend-implementation/10-financials.md).
- **Installed (code + committed, NOT applied migrations):** `0013_finance_foundation.sql`, `0014_sales_documents_and_payments.sql`,
  `0015_finance_reports.sql`. Finance settings (VAT on/off, TPIN, tax codes with effective-dated rates, numbering
  patterns and start numbers, currencies, bank accounts, terms, methods, price list, document templates from an
  uploaded sample, ZRA settings), quotations/pro-formas, invoices, credit notes, approvals above a threshold,
  payments with receipt numbers and allocation, completed-jobs billing, reports (overview, aged debtors,
  statements, VAT summary, CSV), Client 360 → Commercial, client portal → Quotes & invoices (view, accept/decline,
  statement), printable documents at `/document/<id>`, email via Resend (`/api/public/finance-send`).
- **Permissions:** Owner and Accountant hold all finance permissions; Admin holds everything except
  `finance.revenue.view` (no sales/collection totals, no VAT summary). Accountant = Manager base role + Accountant role.
- **Tested:** type check, production build, unit suite 96/96 (adds money/numbering/CSV/email-template tests) and a
  **stub-tested** SQL run: the three migrations applied to a throwaway local PostgreSQL 16 with a minimal stand-in
  for the core schema (`scripts/sql-test/`), then 0013/0014/0015 test scripts passed (permissions per role, gapless
  numbering, quote revisions keeping their number, approvals, issued documents immutable, credit-note cap, payment
  allocation/void, revenue hidden from Admin, statements, client access). The stand-in is not the real schema.
- **Not tested:** anything against the real database (paused), RLS on the hosted project, email delivery, storage
  upload of template samples, the real `jobs`/`store_orders` columns beyond what `types.ts` shows.
- **Checked against committed migrations:** `store_orders.payment_status` values (`invoiced`, `partially_paid`, `paid`)
  are allowed by 0005's CHECK; completed jobs end as `status='closed'` with `completed_at` set (0004), which is what
  billing reads; client organizations are `organization_type='client'`.

## Update — December 17, 2026 (Phase 4: AI assistant built; database still paused)
- **Installed:** assistant panel in the staff console, Super Admin and client portal; reads automatically as the
  signed-in person, reads the current page and one attachment, and turns every change into a Confirm card. Client
  assistant is read-only. Owner/Super Admin settings card on Settings. Migration `0016_assistant.sql` committed,
  **not applied**. Record: `backend-implementation/11-assistant.md`.
- **Tested:** type check, build, unit suite 111/111 (mocked network, including confirm-before-change and client
  refusal), stub-tested SQL run of 0013–0016 (all passed).
- **Not tested:** real model answers (needs the `ANTHROPIC_API_KEY` server secret, owner to add) and anything live.

## Update — December 17, 2026 (Phase 5: Sage sync built; database still paused)
- **Installed:** Financials → Sage. Sage Business Cloud Accounting: test sign-in, send clients / issued invoices /
  credit notes / receipts, bring receipts captured in Sage back as unallocated payments, client linking, sync log.
  Sage 50 / Pastel: connection, agent token and the agent's server endpoint. CSV export for any Sage product.
  Migration `0017_integrations.sql` committed, **not applied**. Record: `backend-implementation/12-sage-sync.md`.
- **Tested:** type check, build, unit suite (mocked network), stub-tested SQL run of 0013–0017 (all passed).
- **Not tested / not built:** no real Sage call yet (needs STGL's Sage API key, user and company); the Windows agent
  program for Sage 50 / Pastel is not built (needs the Pastel SDK and licence); scheduled sync not switched on.

## Update — December 17, 2026 (Phase 6, partly)
- **Installed:** scannable ZRA verification QR on printed/PDF documents (drawn in the browser, no outside QR service);
  the assistant now guides staff to Sage and proposes a document template from an attached sample quotation or invoice.
- **Tested:** unit suite (QR finder patterns, no payload text in the SVG), type check, build.
- **Blocked:** ZRA Smart Invoice (VSDC) connector. ZRA's VSDC request/response format must come from ZRA's official
  specification when STGL registers; it is not guessed because fiscal records are legal records. Keep ZRA switched off.

## Update — December 17, 2026 (Phase 7: non-financial gaps; database still paused)
- **Installed:**
  - Equipment & ZMA → **Photos & documents** per scale: upload (camera/gallery on phones), view, archive; private
    bucket `equipment-documents`, path `<owner org>/<equipment>/<file>`, on the documented 0001 functions.
  - **Maintenance completion:** "Create service job" on each calendar entry raises a maintenance job linked to that
    occurrence (`create_job`); the entry then shows the job and its status. The technician completes it with the
    existing signed job card.
  - Client 360 → **Portal**: the company's sign-in address, its portal settings and an on/off activation switch
    (confirmed per company; nothing switches on automatically).
  - Push to the client app now covers every client company's people instead of finding "Yalelo" by name.
- **Tested:** unit suite (file paths/types, occurrence id, portal config shape rules), type check, build. No browser
  check signed in and nothing live.
- **Needs confirmation when the database runs (guesses that fail loudly, not silently):**
  - **UNVERIFIED — check first when the database is back:** `get_client_portal_configuration(p_organization_id)` /
    `save_client_portal_configuration(p_organization_id, p_configuration)`. These parameter names are a guess (the
    live signatures are not in this repo or the generated types), against the rule not to guess existing contracts.
    The save only sends back keys the database returned and fails with "could not find the function" if the names
    are wrong. Confirm the real signatures, then fix `src/lib/live/portal-config.ts` before anyone uses Client 360 → Portal.
  - Schedule rows' occurrence id key (`occurrence_id`, else `id`); a wrong id is refused by the jobs foreign key.
- **Still held:** closing the calendar occurrence when its job closes (`record_equipment_service` service-details
  format undocumented; calendar writes wait for CAL-D5-C3); gallery images via `register_equipment_image` (return
  shape undocumented); bulk import; calendar automation stays off.

## Update — December 17, 2026 (automatic Sage sync)
- **Installed:** Sage Business Cloud connections can sync automatically (off / hourly / every 6 hours / daily); the
  manual "Send to Sage now" and "Pull receipts" buttons stay. Scheduled route `POST /api/public/cron/sage-sync`;
  migration `0019_integration_schedule.sql` committed, **not applied** (0018 is the mail PR's number).
- **Tested:** stub-tested SQL run of 0013–0017 + 0019 (all passed); unit tests incl. scheduled run (one failing
  connection doesn't stop the others; no Sage secrets → recorded failure, nothing sent); type check; build.
- **To switch on later:** apply 0019, then add an hourly cron job for the route in Lovable Cloud.

## Update — December 17, 2026 (click-through check with made-up data)
- **Tested (mocked-network, NOT live):** `scripts/e2e/mocked-walkthrough.cjs` drives the staff console in Chromium
  with every Supabase call answered by made-up fixtures. 18/18 steps pass with no page or console errors:
  financials overview, quotations (list + New quotation dialog), invoices (list + detail), payments, reports,
  Sage tab (automatic run shown, settings dialog has "Automatic sync"), finance settings, Settings (assistant),
  Equipment & ZMA (Photos & documents dialog, Create service job dialog), Client 360 → Portal tab, job detail,
  knowledge article, assistant panel (mocked answer). This proves the screens load and open; it proves nothing
  about the database functions, which still wait for the database.
- **Bugs found and fixed:**
  - Client 360, job detail, organization detail and knowledge article pages never opened: the list pages were
    parent routes without an outlet, so `/clients/<id>` etc. showed the list again. List routes moved to
    `*.index.tsx` so detail pages render.
  - Financial overview "Invoiced per month" bars rendered at zero height; fixed.
  - Quotation/invoice list: Total and Status columns ran together; spaced.

## Update — December 17, 2026 (suppliers, purchase orders, expenses)
- **Installed:** suppliers, purchase orders with goods received (updates stock), supplier bills and payments, aged
  creditors, expense claims with receipt photo and approval, and a Sage landing area that reads Sage suppliers and
  supplier invoices and compares them with the app. Migration `0020_purchasing_and_expenses.sql` committed,
  **not applied**. Record: [14-purchasing.md](backend-implementation/14-purchasing.md).
- **Tested:** stub-tested SQL 0013–0017, 0019, 0020 (all passed); unit suite 145/145 (mocked network); mocked-network
  click-through 26/26 incl. 8 money-out steps; type check; build. Fixed: Sage comparison columns ran together.
- **Pending:** live database and real Sage; Sage supplier invoice field names unconfirmed (read defensively,
  never pushed); supplier payments to Sage off by default; `expense-receipts` bucket + policies to create;
  supplier bill attachments not wired; mileage claims need the rate per km.

## Update — December 31, 2026 (Help Centre, Part 1: guides)
- **Installed:** guides for every staff and client screen, a Help button that opens the guide for the current screen,
  searchable help centres, and a signed-out `/support` page. No migration, no AI. Record:
  [15-help-centre.md](backend-implementation/15-help-centre.md).
- **Tested:** type check, build, unit suite 418/418, mocked-network browser run 10/10 (NOT live).
- **Pending:** live check waits for the database. App gaps found while writing are listed in the record.

## Update — December 31, 2026 (Help Centre, Part 2: support questions)
- **Installed:** ask form and answers in both portals, staff Support view with internal notes and a waiting count,
  support contact details, guide feedback. Migration `0024_help_and_support.sql` committed, **not applied**; needs 0022
  from the security pull request first. Record: [16-help-and-support.md](backend-implementation/16-help-and-support.md).
- **Tested:** attack tests stub-tested on local PostgreSQL with 0022, type check, build, unit suite, mocked-network
  browser run 20/20 (NOT live).
- **Pending:** applying 0022 and 0024, the live check, and the support address for signed-out visitors.

## Update — December 31, 2026 (AI assistant: read-only release)
- **Installed:** the assistant can no longer propose or make changes; it now knows the open record and the person's role,
  keeps answers and history short, has limits per person and a monthly dollar budget, and logs every lookup. Migration
  `0021_assistant_safeguards.sql` committed, **not applied**. Record: `backend-implementation/11-assistant.md`.
- **Tested:** stub-tested SQL (all passed); unit suite 164/164 (mocked network); mocked-network click-through 29/29;
  type check; build.
- **Pending:** live database, `ANTHROPIC_API_KEY`, `ASSISTANT_SIGNING_SECRET` (server and database), the 30-question
  acceptance set, and approval of the security standard before any change tool.

## Update — December 31, 2026 (security hardening)
- **Installed:** approved security plan, stages 1 and 2: browser protection headers, request limits, plain errors, safer
  finance email, patched packages, checks on every push. Migrations `0022_security_hardening.sql` and
  `0023_storage_rules.sql` committed, **not applied**. Record: [15-security-hardening.md](backend-implementation/15-security-hardening.md).
- **Tested:** stub-tested attack run and finance SQL 0012–0020 (passed); unit suite 156/156 (mocked network); type check;
  build; signed-out browser check of the production build with the script policy on.
- **Pending:** apply on resume, repeat the attacks per role on the live database, second sign-in code, Android and
  Lovable editor checks. `is_protected_membership`'s parameter meaning needs confirming.

## Update — January 2, 2027 (live database read, migrations corrected)
- **Installed:** nothing new in the live database. It answers again and holds migrations `0000`–`0009`, file for file. The
  published app is commit `7de9534` (2026-12-10); `main` is not published.
- **Tested on a local copy of the live structure** (real tables, rules, triggers and all 293 functions, no data; not the
  live database): `0010`–`0024` apply in order without error, and the finance, Sage, purchasing, assistant, security and
  support tests pass against the real permission functions.
- **Corrected before applying:** `0012` withdrawn; `0022` and `0023` rebuilt on the live versions. Record:
  `backend-implementation/15-security-hardening.md`. Two SQL tests that depended on the year 2026 now work in any year.
- **Pending:** the owner's go-ahead to apply, a backup first, then publishing and per-role checks with real accounts.
