# Roadmap
## Current request — report media and real repair records
- [ ] Upload private photos/videos and display them to authorized clients and Spruceland staff.
- [ ] Add client approval of real repair cards and printable real-record cards.
- [ ] Remove demo jobs, inventory and orders from operational list pages.
- [ ] Verify portal entry links, permissions, regressions and record tests/remaining work.
## Portal access completion — November 28
- [x] Connect invitation navigation, replace cached client session access checks, and verify account/invitation flows.
- [x] Replace client demo sign-in with verified email accounts and authorized company/store selection.
- [x] Repair leadership access for Super Admin, STGL Admin, Owner and Yalelo Admin.
- [x] Add shared permission-scoped invitations for staff and client administrators; fix invitation acceptance tokens.
- [ ] Test signed-in portal and invitation flows with real accounts (signed-out guards verified; Super Admin account confirmed in DB).

Active: Master Backend Implementation Stages 1–5 — live status in `docs/backend-implementation/00-tracker.md`.
- [x] Phase A audit
- [x] Phase B Stage 1 close-out
- [x] Phase C Stage 2 auth & security (backend)
- [x] Phase D Stage 3 equipment & compliance (backend)
- [ ] Phase E breakdowns & jobs
- [ ] Phase F inventory & client store
- [ ] Phase G technician ops & job cards
- [ ] Phase H internal notifications
- [ ] Phase I handover

# Client portal delivery

## Current request — Stage 1 backend foundation
- [x] Verify the existing schema, privileged SQL function and grants without changing foundation data.
- [x] Implement self-only, verified-email leadership provisioning with numbered server secrets.
- [x] Test rejection paths and allowlist rules without creating users or changing real privileges.
- [x] Document compatibility findings, deployment status and secure manual tests.
- [x] Restore frontend authentication edits from the superseded request; preserve the pre-authentication UI.

- [ ] Verify successful provisioning, concurrency, revocation and audit creation; blocked on approved existing verified accounts and an integration environment authorized for privilege-changing tests.
- [x] Confirm published missing-token and invalid-token rejection paths: both returned 401 with expected generic JSON.

## Later stages (outside Stage 1)
- Frontend authentication integration is explicitly deferred to Stage 2 by the attached instructions.
- Operational repositories, native apps and production workflow acceptance remain later-stage work.

## Prior UI delivery
- [x] Restore the approved phased plan and inspect existing portal screens.
- [x] Shared client-ticket audit tracking and workflow validation delivered; regression tests pass.
- [x] Architecture, domain, access, environment and backend/Capacitor documentation delivered.
- [x] Original repair-to-approval browser workflow verified in the prior UI phase; no new browser lifecycle claim for Stage 1.
- [x] Remaining production work documented; screens and operational data remain mock-backed.
- [x] Backend Stages 1–5 (see docs/backend-implementation/99-handover.md)
- [ ] Stage 6 push/email providers — needs OneSignal and Resend keys
- [ ] Leadership grant/revoke live test — needs approved staff emails

## Final MVP (current)
- [x] Resend email: invitations, new breakdowns, escalations; live test delivered
- [x] OneSignal push sender (Technician + Yalelo apps) and 5-minute dispatcher
- [x] Capacitor setup for com.sprucelandiq.technician / com.sprucelandiq.yalelo
- [x] GitHub APK workflow for both apps (debug; release when signing key added)
- [x] Real staff sign-in (email/password, first-time account, password reset, approved leadership emails get access automatically); staff pages blocked without staff access
- [x] App icons, splash screens (STGL; Yalelo × STGL), 5-second progress loader and welcome pop-up on app open and sign-in
- [x] Client portal sign-in on real accounts; signed-in clients report breakdowns to Cloud and see live status
- [ ] Equipment/ZMA, breakdowns/jobs/job cards, stock/store screens on real data (plan steps 3–5)
- [ ] Image uploads, bulk import, Coming-soon modules — next run
- [ ] Job card company details — waiting on STGL address/phone/registration/tax numbers

- See docs/build-status.md for current build state and remaining work.
