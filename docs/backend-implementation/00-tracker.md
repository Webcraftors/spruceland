# Spruceland IQ — Eight-stage development tracker

Updated: 2026-12-31. The live database is the source of truth; repository migrations are not a complete baseline.

## Checkpoint — December 31, 2026 (Help Centre Part 1, frontend only)
Guides for every screen, a Help button, searchable help centres and a signed-out `/support` page. No migration.
Tested: type check, build, unit suite, mocked-network browser run. Not tested live. Record: [15-help-centre.md](15-help-centre.md).
Part 2, support questions, is built with committed, unapplied migration 0024 (needs 0022 first), stub-tested only.
Record: [16-help-and-support.md](16-help-and-support.md).

## Checkpoint — December 31, 2026 (AI assistant read-only release, database still paused)
Assistant made read-only and tightened (open-record context, limits and budget, activity log, signed server entries,
shorter answers) with committed, unapplied migration 0021; details and evidence in [11-assistant.md](11-assistant.md).
Tested: stub-tested SQL, unit suite 164/164, mocked-network click-through 29/29, type check, build. Not tested: any real
model answer or live database call. New server secret needed: `ASSISTANT_SIGNING_SECRET`.

## Checkpoint — December 17, 2026 (Phase 7, frontend only)
Installed: equipment photo/document uploads; service jobs from calendar occurrences (completed with the signed job
card); Client 360 → Portal setup/activation screen (shape-driven read; save parameter names unconfirmed); client-app
push for every client company. No migration. Not tested live. Occurrence closure on job completion stays held
(CAL-D5-C3 and undocumented `record_equipment_service` details).

## Checkpoint — December 17, 2026 (purchasing and expenses, database still paused)
Suppliers, purchase orders, supplier bills/payments, aged creditors, expense claims and Sage supplier landing/compare
installed in code with committed, unapplied migration 0020; details in [14-purchasing.md](14-purchasing.md).
Tested: stub-tested SQL, unit suite 145/145, mocked-network click-through, type check, build. Not tested live.

## Checkpoint — December 17, 2026 (Phase 6, partly)
Scannable ZRA QR on printed documents; the assistant points staff to Sage and to template-from-sample. The ZRA VSDC
connector is **blocked** on ZRA's official VSDC API specification (not guessed). No new migration.

## Checkpoint — December 17, 2026 (Sage sync, Phase 5, database still paused)
Sage sync installed in code with committed, unapplied migration 0017; details and evidence in
[12-sage-sync.md](12-sage-sync.md). Tested: type check, build, unit suite (mocked network), stub-tested local
PostgreSQL run of 0013–0017. Not tested: any real Sage call (no credentials yet) or live database call. The Sage 50 /
Pastel agent program is not built (server side is).

## Checkpoint — December 17, 2026 (AI assistant, Phase 4, database still paused)
AI assistant installed in code with committed, unapplied migration 0016; details and evidence in
[11-assistant.md](11-assistant.md). Tested: type check, build, unit suite 111/111 (mocked network), stub-tested
local PostgreSQL run. Not tested: any real model call (no API key yet) or live database call.

## Checkpoint — December 17, 2026 (financials Phases 1–3, database still paused)
Financials installed in code with three committed, unapplied migrations (0013–0015); details, permission matrix and
evidence in [10-financials.md](10-financials.md). Tested: type check, build, unit suite, and a stub-tested local
PostgreSQL run of the new SQL. Not tested: anything live. Financials is no longer demo.

## Checkpoint — December 16, 2026 (frontend only, database still paused)
Super Admin had no platform-level screens at all (STGL console reused verbatim); Team and Permissions were
demo data. All three are now installed against already-documented, already-typed database functions — see
`docs/build-status.md`'s December 16 entry for exactly which functions back Team, Permissions and the new
Super Admin → Organizations screens (members, roles, sites, applications, configuration per organization).
Dashboards/Jobs/Inventory/Orders/Equipment were found to already be live when the code was read — the
"demo" status several planning docs still carried for Dashboards was stale, not current. Tested: full
type-check, three build modes, unit suite 73/73 — not tested: anything needing a live call (database
paused). Still demo: Client 360, Knowledge base, Financials.

## Status definitions
- **Installed:** implementation exists; this does not imply acceptance testing has passed.
- **Tested:** a named check passed, with its source recorded. Historical or owner-supplied results are not new tests run this session.
- **Pending:** missing implementation, acceptance validation, or an external dependency.

| Stage | Scope | Installed | Tested / evidence | Pending |
|---|---|---|---|---|
| 1 | Foundation, organizations, permissions, audit, leadership | Backend foundation and handler-authenticated provisioning | Historical foundation review; rejection paths checked | Approved-account grant/revoke acceptance; complete schema baseline |
| 2 | Authentication, invitations, portal boundaries | Staff/client real sign-in, isolated client sessions, invitation pages and departmental/location permission functions | Historical backend 12/12; signed-out guards | Signed-in invitation/confirmation, leadership and cross-portal departmental acceptance |
| 3 | Equipment, compliance, maintenance calendar and lifecycle | Equipment/compliance; calendar/lifecycle integration; equipment replacement and maintenance cancellation | Historical equipment 31/31; **CAL-D5-C2: 20/20 passed (owner-reported, 2026-12-02)** | **CAL-D5-C3 functional and concurrency validation**; live UI acceptance, equipment uploads/import/transfer/completion |
| 4 | Breakdowns, jobs, inventory and store | Backend workflows; live client reporting, staff jobs/stock/orders, private media and client repair approval interfaces | Historical shared Stages 4–5 backend 109/109 | Real-account media/approval/print checks; remaining demo/client store surfaces |
| 5 | Technician operations and job cards | Pickup/lifecycle, card revisions, repair-record views and client approval | Historical shared 109/109 | Live printable cards, digital signatures, STGL company particulars and phone workflow acceptance |
| 6 | Notifications, dashboards, settings, Super Admin | Email/push dispatchers, inbox/outbox backend; invitation sending | Prior email-provider acceptance reported | Real-device push; live dashboard/inbox/settings and Super Admin acceptance; calendar automation approval and validation |
| 7 | Portal UI and native apps | STGL Owner/staff console, Client portal, Super Admin access foundations; two Capacitor flavors with shared web UI | Android pipeline success reported by owner; historical UI/unit checks | Real-account departmental permissions; desktop/mobile review; APK calendar and lifecycle acceptance |
| 8 | Production acceptance and release | Build workflow and handover documentation | No complete production acceptance claim | Full schema backup; Dev/Staging/Prod separation; security/acceptance matrix; release approval |

## Synchronization checkpoint — December 10 (portal backend + Client 360 roadmap)

Full reconciliation: [09-portal-client360-reconciliation.md](09-portal-client360-reconciliation.md).

### Installed (owner-reported backend; not re-verified here — hosted database paused)
- AUDIT-01, PORTAL-01, PORTAL-02-A/B, PORTAL-02-C1/C2/C3.
- Functions `get_client_portal_access`, `get_client_portal_configuration`, `save_client_portal_configuration`, `can_manage_client_portal`, `enforce_client_portal_configuration`; `get_portal_access` preserved.

### Tested (owner-reported)
- PORTAL-02-C4-A 26/26, C4-B 45/45, C4-C 40/40, C5-A 42/42.
- Frontend unit suite 59/59 re-run 2026-12-10 (this session).

### Pending
- PORTAL-02-C5-B runtime concurrency; PORTAL-02-C5-C final validation.
- PORTAL-02-D frontend integration — **partially installed**: dedicated invitation-only entrances and safe optional branding presentation. Frontend still calls `get_portal_access`; dedicated configuration/activation function contracts and generated types need the running database.
- Temporary agent test account access removal, Super Admin sign-out browser check — database paused.

### Updated development sequence
1. PORTAL-02-C5-B → 2. PORTAL-02-C5-C → 3. PORTAL-02-D → 4. CLIENT-360-A → 5. CLIENT-360-B → 6. CLIENT-360-C → 7. PORTAL-03-A → 8. PORTAL-03-B → 9. PORTAL-03-C → 10. CAL-D5-C3 → 11. remaining operational/financial/inventory/HR/ERP → 12. final MVP integration, security testing, APK deployment.

### Standing gates (added)
No independent migrations; no edits to validated SQL functions; corporate portals stay inactive; maintenance scheduler stays off; no later stage begins without explicit instruction; no mock data in place of operational records.

## Portal entrances checkpoint — December 8–9

### Installed
- Main address opens Client sign-in; no portal chooser is shown to visitors.
- Separate sign-in addresses: `/client` (clients), `/stgl` (STGL Owner, Admin, staff), `/super-admin` (Super Admin only). Sign-in pages do not link to each other; `/login` redirects for the installed apps. Each entrance admits only server-verified matching access.
- Live notification inbox in the console bell; sample pop-up alerts removed.
- Company details form reads and saves through the existing branding functions.
- Drawn digital signature on job completion; completion without a drawn signature is refused in the UI.

### Tested (2026-12-08, sandbox browser + unit suite 59/59)
- Main address and three entrances show only their own sign-in; signed-out console returns to `/stgl`.
- Bell shows the real (empty) inbox.
- Company details load; save and signed job completion verified as rolled-back dry runs only.
- Super Admin lands on People & invitations.

### Pending
- Super Admin sign-out returning to `/super-admin`: implemented and unit-tested, browser confirmation not obtained.
- Real company-details save and real signed job completion by an authorized user.
- Separate approved people signing in at each entrance (one account currently holds all four leadership roles by owner decision; to be split later).
- Remove the temporary agent test account's STGL Owner / Super Admin access (`agent-test+ccb8c862@example.com`) — **blocked 2026-12-09: hosted database paused, workspace out of Cloud credits**.
- Real-device push and APK checks.

## Calendar checkpoint — December 2

### Installed (owner-reported)
- Maintenance calendar and equipment lifecycle integration.
- Equipment replacement and maintenance cancellation integration.
- RLS, API permissions and operational data integrity preserved.

### Tested
- **CAL-D5-C2 passed all 20 validation checks**, supplied by the owner. The underlying validation report is not in this repository; this session does not independently re-certify it.
- Read-only configuration check: `enabled=false`, `integration_ready=false`; timezone Africa/Lusaka, daily execution 02:00, horizon 12 months.
- Read-only schedule metadata: `spruce-maintenance-calendar-daily` is **inactive**. The separate notification dispatcher remains active; it is not calendar automation.

### Pending / approval gate
- **CAL-D5-C3 functional and concurrency validation remain pending.** Do not mark complete based on frontend/unit tests.
- Calendar automation remains **disabled**. Activation requires explicit owner approval; no switch, schedule change, occurrence generation or automation write belongs to this UI slice.
- Replacement/cancellation write controls wait for CAL-D5-C3 validation; show persisted lifecycle and cancellation status without reimplementing the database rules.

## Current UI slice
- Connect staff/Owner/Super Admin equipment and Client service schedules to existing owner-scoped read functions.
- Use independent staff/client credentials; backend functions enforce tenant, location, department and operation access. UI filters only narrow those results.
- Display persisted `due_on`, calendar month/window and derived `due_status`, including cancelled/completed/skipped and unavailable equipment.
- Share schedule presentation across the two APK web interfaces. Do not introduce separate native calendar logic.
- Verification results and remaining manual checks: `docs/backend-implementation/08-calendar-ui-checkpoint.md`.

## Historical baseline (2026-11-24)
45 public tables (all RLS enabled), 162 functions, 22 triggers and 153 indexes were observed at the original audit. These counts are historical, not the current schema count. Operational access is intentionally function-only. Do not rebuild another environment from the incomplete repository migrations alone.

## Safeguards
No duplicate backend functions, changes to validated database structures, new grants or permission policies, or activation of calendar automation without approval. Keep installed, tested and pending states separate. Preserve staff-owned breakdown email drafts.

## Checkpoint — 2026-12-11 (frontend only; database paused, no migrations, no validated function changed)
| Item | Installed | Tested | Pending |
|---|---|---|---|
| PORTAL-02-D `/client/{slug}` entrance | Yes — slug-scoped access, no company picker, invitation-only on dedicated addresses | Unit rules; signed-out browser check | Configuration-driven branding/activation, configuration screen, signed-in acceptance |
| Equipment move between sites | Yes — Equipment & ZMA, existing `transfer_equipment` with record-version check | Unit rules only | Live move by an authorized account |
| Bulk equipment import UI | No | — | Confirm row format of `create_equipment_import` from the running database first |
| Test-account access removal, Super Admin sign-out, real saves | — | — | Database must be running |
| Calendar automation | Disabled, untouched | — | Owner approval |


## Checkpoint — December 15, 2026 (frontend only)

### Installed
- Client home and ticket lists share authorized report reads with identity/company/site cache keys, retry and explicit stale-report warning on refresh failure.
- Removed local ticket/equipment/calendar fallback records from all client operational routes; profile no longer publishes sample company contacts/help-desk numbers.
- Breakdown reporting uses existing reporting/media functions only; equipment loading failure is distinct from an empty registered-equipment list and can be retried.
- Safe optional branding from the authenticated selected organization flows to workspace colors, logo and welcome splash. Neutral defaults remain when fields are absent.

### Tested
- 73/73 unit tests passed; regression checks include separate cache entries, no local-data fallback, rejection propagation and safe branding values.
- Signed-out `/`, `/client/yalelo`, `/stgl`, `/super-admin` at 1001×555 and 390×844: correct entrances, no horizontal overflow, no browser runtime errors.
- **Mocked-network browser dry run only:** sign-in → configured workspace/report → tickets → refresh failure/retry → ZMA schedule → profile → dedicated-address sign-out, desktop and phone sizes. No real account, database save, permission enforcement or email/push delivery was verified by this dry run.
- Latest preview compilation: build OK.

### Pending / unchanged gates
- Dedicated `get_client_portal_access` / `get_client_portal_configuration` integration and configuration management await validated signatures/results and refreshed generated types from the running backend. Optional presentation is not proof of database-configured branding or activation enforcement.
- Database was previously reported paused; no resume or live query attempted in this session. Real accounts, saves, temporary test-account access removal and live transfer/signature acceptance remain blocked.
- Physical phone/push acceptance, company particulars, Client 360, public onboarding and remaining ERP work remain pending.
- No migrations, validated SQL edits, corporate portal activation, calendar automation or provider changes.

## December 31, 2026 — security hardening
- Installed: approved security plan stages 1–2 (server code, 0022, 0023). Not applied. See [15-security-hardening.md](15-security-hardening.md).
- Tested: attack tests on a stand-in database, unit suite, type check, build, signed-out browser check.
- Pending: database resume, then apply, live role tests and the second sign-in code.
