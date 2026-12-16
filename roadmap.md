# Roadmap

Authoritative eight-stage status: `docs/backend-implementation/00-tracker.md`.
Current checkpoint and test checklist: `docs/backend-implementation/08-calendar-ui-checkpoint.md`.
Active ordered build plan for remaining MVP scope: `docs/remaining-build-plan-2026-12-16.md` (supersedes `docs/mvp-build-plan-2026-12-15.md`).

## Current slice — maintenance calendar alignment (December 2, 2026)
- [x] Record calendar/lifecycle installation, replacement/cancellation integration, owner-reported CAL-D5-C2 20/20 and CAL-D5-C3 pending.
- [x] Connect staff/Owner/Super Admin equipment and real Client schedules to existing owner-scoped read functions; share presentation across APK interfaces.
- [x] Add calendar adapter regression checks and run all tests (49/49); preview build OK.
- [x] Verify calendar settings and daily schedule remain disabled; no validated backend structures/functions changed.
- [x] Record installed/tested/pending states and precise manual acceptance checklist.
- [ ] Authorized Owner/Client/Super Admin and departmental E2E acceptance — approved assigned sessions unavailable; unassigned entry gates only checked.
- [ ] CAL-D5-C3 functional/concurrency validation — approved backend validation procedure/test environment required.
- [ ] Calendar automation — requires explicit owner approval after readiness/validation; stays disabled.

## Agreed sequence (2026-12-10) — do not start a step without explicit instruction
- [ ] PORTAL-02-C5-B runtime concurrency, then C5-C final validation — owner's SQL validation process.
- [~] PORTAL-02-D dedicated portal frontend — installed 2026-12-11: `/client/{slug}` entrance, no company picker or fixed Yalelo branding on the web, invitation-only (no account creation) on dedicated addresses; browser-checked signed out, unit-tested. Pending: branding and activation from `get_client_portal_configuration` / `get_client_portal_access` (generated types need refreshing, database paused), portal configuration screen, signed-in acceptance.
- [ ] CLIENT-360-A profiles → B history/bulk import → C invitations/account linking.
- [ ] PORTAL-03-A/B/C public customer backend, hybrid onboarding, public STGL APK.
- [ ] CAL-D5-C3 → remaining ERP modules → final MVP integration/security/APK deployment.
- See `docs/backend-implementation/09-portal-client360-reconciliation.md`.

## Current continuation — December 15, 2026 (frontend only)
- [x] Remove local/demo records from client home, tickets, ticket details, reporting and schedule; remove invented contact details from profile.
- [x] Share identity/company/site-keyed report reads between home and tickets; preserve loaded reports with a visible refresh-failure warning and retry.
- [x] Apply safe optional branding from the authenticated selected organization to the workspace and welcome screen; keep neutral fallback branding.
- [x] Add clear equipment loading/failure/retry states and use only the existing backend reporting/upload functions.
- [x] Run 73 unit tests and signed-out desktop/phone browser checks; fixture-only workspace/report/retry/schedule/profile/sign-out checks passed.
- [ ] Read and enforce portal configuration/activation through the validated dedicated functions — paused backend and undocumented function contracts/generated types block this. No portal activation performed.
- [ ] Real-account sign-in/sign-out, real reporting/saves, temporary access cleanup — paused backend.
- [ ] Physical APK/push acceptance — phone and published app required.

## Remaining application work
- [ ] Real-account signup/confirmation/invitation, leadership grant/revoke and cross-portal permissions acceptance — requires approved accounts/test assignments.
- [ ] Real report-media upload/view, repair approval and live printable cards E2E acceptance; earlier interfaces installed but not fully validated.
- [x] Printable job card page reads real repair cards (staff or client session) — installed; signed-in print check pending approved accounts.
- [x] Staff report navigation and drawn digital signatures — installed; dry-run checked, real signed completion pending.
- [x] Separate sign-in addresses (`/client`, `/stgl`, `/super-admin`), main address opens Client sign-in — browser-checked 2026-12-08.
- [x] Live notification inbox in the bell; company details form — installed; real save pending.
- [ ] Remove temporary agent test account access and confirm Super Admin sign-out in a browser — hosted database still paused 2026-12-10 (Cloud credits required). Unit suite 59/59 re-run 2026-12-10.
- [~] Equipment interfaces — move-between-sites installed 2026-12-11 on Equipment & ZMA using existing `transfer_equipment` and `get_managed_locations` (unit-tested rules; live move untested, database paused). Pending: documents/images upload, bulk import (row format must be confirmed from the validated import function before any screen is built), maintenance completion.
- [ ] Connect remaining demo dashboard/client/store/financial surfaces to real authorized data.
- [ ] Complete live dashboards, notification inbox/settings and Super Admin operational coverage.
- [ ] Physical APK/calendar/push acceptance — devices and published UI required; Android pipeline success owner-reported.
- [ ] STGL job-card particulars — owner address/phone/registration/tax details required.
- [ ] Full schema baseline/backup, isolated Dev/Staging/Prod, security/responsive acceptance and release approval.

## Installed earlier (not blanket E2E certification)
- Backend Stages 1–5; historical backend validation results preserved in tracker.
- Staff/client auth and independent sessions, invitations, leadership access foundations.
- Live client breakdown reporting/equipment picker, private media interfaces and repair approval.
- Live operational jobs, inventory and orders replacing duplicate demo lists.
- Email/push senders and notification dispatcher; prepared email drafts preserved.
- Both Capacitor flavors, branding/splash and GitHub Android workflow.
