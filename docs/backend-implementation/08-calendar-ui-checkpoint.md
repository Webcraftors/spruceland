# Maintenance calendar UI checkpoint — 2026-12-02

## Delivered / installed
- Eight-stage tracker updated with separate installed, tested and pending columns.
- Staff equipment screen now supplies an explicit owner organization (the prior null owner was incompatible with the existing function contract). Owner choices come from existing portal access and, where allowed, service relationships.
- Shared, read-only maintenance calendar uses existing `list_equipment_maintenance_schedule`; retrieves all pages, displays persisted `due_on`, calendar month/service windows and database-derived status. Month, equipment/service search and status filters include cancellation, paused and unavailable-equipment states.
- Real Client schedule uses the independent client authentication client, client owner scope, and selected-location narrowing. ZMA tab reads existing compliance results instead of demo dates. Demo rendering remains confined to sessions without a real user ID.
- Owner/staff and Super Admin use the same equipment page under existing staff access; the two Capacitor apps load the same web interfaces. No native build/config change or new portal access grant was introduced.
- Equipment compliance summary now uses the actual backend values `compliant` and `never_verified`.
- Required route metadata completed where the review found title-only definitions; no business workflows changed on those routes.

## Verification
- Unit/regression suite: **49/49 passed**, including seven new calendar adapter tests (scope arguments, selected location, permission errors, missing company, pagination, preserved status, month filtering).
- Preview build log after calendar changes: **build OK**; final check recorded before commit.
- Temporary account browser check: equipment redirected to staff sign-in; isolated client schedule redirected to client sign-in; neither exposed the calendar; no runtime errors. The check ran as a temporary test user, not the owner. No roles, memberships, business records or grants were written for this check.
- This verifies the unassigned entry gates only, **not authorized calendar workflows or departmental enforcement end-to-end**. An approved account/session was unavailable; no validated access structures were changed to manufacture one.
- Read-only database/cron checks: calendar `enabled=false`, `integration_ready=false`; daily calendar schedule inactive. Separate notification dispatcher remains unchanged and active.
- CAL-D5-C2 **20/20** is owner-reported backend evidence, not the seven frontend tests and not a new validation run.

## Still pending
1. **CAL-D5-C3 functional/concurrency validation.** Requires the approved backend validation procedure and suitably scoped test accounts/environment; no concurrent mutation tests were attempted against live operational data.
2. Authorized Owner, Client and Super Admin browser acceptance, including differing department/location assignments and account switching. Requires approved assigned accounts; the current temporary account has no portal assignment.
3. Physical Technician/Yalelo APK acceptance and real-device push. Requires installed apps/devices and publication of the changed web UI; no new APK build was run.
4. Replacement/cancellation write controls and automation activation: held until CAL-D5-C3 validation and explicit automation approval. Existing installed backend functions/structures are unchanged.
5. Earlier remaining work: live report media/repair approval/print flow, uploads/import/transfer, signatures, client store, dashboard/settings/Super Admin coverage and production readiness; see eight-stage tracker.

## Owner acceptance checklist (after signing in)
- Owner/staff: Equipment & ZMA → choose an authorized client company → confirm register, verification counts and maintenance occurrences correspond to that company. Unauthorized company/department data must not be returned.
- Client: Schedule → Service → compare persisted dates, service window and cancellation/unavailable states with the approved backend validation records; change month/status/search and clear filters. ZMA must show that assigned store's real records.
- Super Admin: Equipment & ZMA → switch companies; confirm no prior company's register is shown while loading. Sign out and switch accounts; previous schedule data must not appear.
- Repeat on narrow mobile screens and both installed APKs. Check long names, filters, dates, errors, refresh and empty results.
- Verify database calendar settings and daily schedule remain disabled after these **read-only** checks. Do not activate automation as part of acceptance.

## Backend safeguards
No migrations, new functions, table grants, RLS changes, operational mutations, occurrence-generation calls or calendar schedule writes in this session. No prepared breakdown email draft reads/writes. Frontend filtering never replaces database authorization.
