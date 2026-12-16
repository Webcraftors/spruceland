# MVP completion plan — 2026-12-15

> Superseded on 2026-12-16 by [`remaining-build-plan-2026-12-16.md`](remaining-build-plan-2026-12-16.md). Kept as history.

Authoritative status: `backend-implementation/00-tracker.md`. This document is the ordered work plan for
finishing the remaining MVP scope end-to-end while the hosted database is paused, and for what happens once it's
resumed. See `CLAUDE.md` for the standing rules (no independent migrations, no mock data as operational data,
no table grants, etc.) that every epic below must respect.

## How we're working while the database is paused
- Frontend/UI, validation logic, repository adapters and new SQL (as migration files) can all be written and
  reviewed now. Nothing new gets applied to the database until the owner confirms it's resumed.
- "Done" during this period means: unit-tested, type-checked, buildable, and browser-verified against a mocked
  network where relevant — not "verified against real data." Every status update says which of these it is,
  matching the convention already used in `build-status.md`.
- Each epic below lists its **DB-blocked** items separately so progress doesn't quietly get overstated.

## Progress — December 16, 2026
Before building, every route's actual rendered component was read (not just doc claims) to avoid
duplicating work. That surfaced two corrections: Dashboard/Jobs/Inventory/Orders/Equipment were already
live (several docs still called Dashboards "demo" — stale), and Super Admin had no platform-level screens
at all, not just incomplete ones. Landed since: **Epic 3** (Team, Permissions) — done, live. **Super Admin**
— not originally its own epic; added one (Organizations: list, create, members/roles/sites/applications/
configuration per org) since the gap was real and blocking. **Epic 2** (Client 360) — equipment, compliance,
maintenance, breakdowns, jobs and sites sections done, live; commercial records still "Coming soon" (needs
Epic 5). **Epic 5** (Financials) — no backend built (correctly — still blocked on owner definitions), but
the page no longer presents invented numbers as if real; replaced with an honest placeholder. See
`docs/build-status.md`'s December 16 entries for exactly which database functions back each screen.
Remaining: **Epic 6** (Knowledge base) — net-new backend (new table + functions), worth a short scoping
conversation with the owner before building against a paused database with nothing to test it against.
Epics 1, 7–11 unchanged from below.

## Epic order

### 0. Housekeeping (small, do first)
- Reconcile the stale early-phase docs (`architecture.md`, `domain-model.md`, `access-matrix.md`,
  `backend-contract.md`, `docs/README.md`) — they describe the pre-backend design intent and now read as if no
  backend exists. Mark them clearly as historical/design-intent documents, or fold the still-true parts into
  current docs, so a future reader doesn't mistake them for current status.
- Keep this plan file updated as epics land, instead of only updating the tracker summary.

### 1. PORTAL-02-D — dedicated client portal entrances
- Replace the shared `/client` entrance's company picker with slug-scoped `/client/{slug}` access per
  organization (partially installed already — confirm what's there).
- Portal configuration screen (branding, activation toggle) under Clients, backed by
  `save_client_portal_configuration`.
- Switch frontend reads from `get_portal_access` to `get_client_portal_access` /
  `get_client_portal_configuration` once their contracts are confirmed from the running database — **DB-blocked**:
  generated types need refreshing against a live schema before this switch can be made safely; build the UI
  against the documented function names now, wire the real calls once resumed.
- Remove the hardcoded Yalelo branding/push-routing special-casing (`/client` logo/title, `dispatch.server.ts`
  org-name matching, `YALELO_ADMIN_EMAIL_` prefix) in favor of organization-configuration-driven values. Keep
  per-client APK package names as the one legitimately hardcoded exception.

### 2. Client 360
- **A — profiles & branches**: live company profile page (`/clients`, `/clients/$id`) composed from data that
  already exists live elsewhere (equipment, compliance, schedule, breakdowns, job cards) instead of
  `src/data/clients.ts`. Commercial records (contracts, quotations, invoices, payments) need owner-confirmed
  definitions before they're anything but "Coming soon."
- **B — bulk import**: equipment / ZMA certificate / service history import from Excel/CSV, with preview and
  duplicate check. **DB-blocked**: `create_equipment_import`'s expected row format is not documented in this
  repo and must be read from the running database before this screen is built — do not guess the contract.
- **C — invitations & account linking**: invite a contact and link them to an existing organization account
  rather than creating a duplicate.

### 3. Team, permissions & roles (replace demo)
- `/permissions` and `/team` currently render from static config (`src/lib/session.ts`), not real grants. Wire
  to the real permission-grant functions so role/department configuration is live, respecting Stage 1's
  leadership provisioning model (grant/revoke through the existing transactional SQL function, not new ad-hoc
  writes).

### 4. Dashboards
- Replace demo KPI cards/boards with real aggregates: open/overdue breakdowns, job throughput, equipment
  compliance status, inventory levels — all read through permission-scoped functions, not direct table reads.
- Super Admin operational coverage (cross-tenant view, platform-level metrics).

### 5. Financials
- Currently demonstration calculations only. **Owner input needed** (see "Needed from the owner" below) before
  this becomes more than placeholders: recognized vs. collected revenue, recurring contract revenue, tax,
  depreciation, expense categories, mileage reimbursement per office.
- Until those definitions exist, keep unfinished financial views explicitly labeled "Coming soon" rather than
  shipping numbers nobody has defined — this matches the existing plan's own stated approach.

### 6. Knowledge base
- `/knowledge` and `/knowledge/$slug` are on demo data (`src/data/sops.ts`). Needs a real content model (likely
  a simple CMS-style table + storage for attachments) — scope this with the owner; low architectural risk
  either way, so it can proceed without blocking on other epics.

### 7. Equipment: uploads, transfer, completion
- Photos/documents upload to private storage (signed URLs, MIME/size validation) — equipment registration,
  verifications, maintenance completion records.
- Maintenance completion workflow (marking a scheduled service/ZMA check done, independent of breakdown repair).
- Equipment-move-between-sites is already installed (`transfer_equipment`); confirm live-move acceptance once
  resumed.

### 8. Calendar automation activation (CAL-D5-C3)
- Functional and concurrency validation remain pending — this needs the owner's SQL validation process, not
  frontend work. Automation (the daily schedule) stays disabled until explicitly approved after validation
  passes; do not flip it on as part of any other epic.

### 9. Public customer onboarding (PORTAL-03)
- Public registration, company-claim-with-approval, duplicate prevention, and a third Capacitor flavor (public
  STGL app) distinct from the invitation-only Technician/Yalelo builds. This is net-new scope, not a gap in
  something already built — sequence it after Client 360 and portal activation are solid, since it reuses both.

### 10. Remaining ERP/HR modules
- Not yet scoped beyond "Coming soon" placeholders in the existing plan. Needs owner input on what's actually
  required for MVP (payroll was explicitly called out as out-of-scope/"coming soon" earlier) vs. what can wait
  past MVP. Don't build speculative HR/ERP surface area without that scope.

### 11. Production acceptance (Stage 8) — do last, after database resume
- Full schema backup/baseline (migration history before Stage 3 was applied manually — capture a true baseline
  now that the schema is larger).
- Isolated Dev/Staging/Production backends (explicitly deferred by the owner for now — revisit when epics 1–9
  are solid, not before).
- Security/responsive acceptance matrix, real-device push/APK acceptance, release approval.
- Remove the temporary agent test account's STGL Owner / Super Admin access
  (`agent-test+ccb8c862@example.com`) as one of the first things done once the database is back — it's been
  blocked since 2026-12-09 purely because of the pause.

## Needed from the owner (consolidated, carried over from existing plans)
1. STGL job-card particulars: address, phone, email, website, registration and tax numbers.
2. A test email address for live Resend delivery checks (once resumed).
3. Approved staff emails for the leadership grant/revoke live test (once resumed).
4. Corrected Yalelo Firebase `google-services.json` — both uploaded files were registered to
   `com.sprucelandiq.technician`; Yalelo needs its own Firebase Android app registered to
   `com.sprucelandiq.yalelo`.
5. Financial definitions (see Epic 5) before financials moves past placeholders.
6. HR/ERP scope for MVP (see Epic 10).
7. Explicit approval gate before: calendar automation activation, corporate portal activation per client, and
   any production acceptance / Dev-Staging-Prod split work.

## When the database resumes
First actions, in order: confirm resume with the owner → remove the temporary agent test account's elevated
access → regenerate `src/integrations/supabase/types.ts` from the live schema → re-run the full unit suite
against real auth where applicable → work the **DB-blocked** items listed above in epic order → only then
return to Stage 8 production acceptance.
