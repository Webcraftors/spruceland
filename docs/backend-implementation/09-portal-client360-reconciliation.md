# Portal backend and Client 360 — reconciliation (2026-12-10)

Inspection of the frontend only; the hosted database was paused, so backend items are owner-reported. Nothing was implemented, migrated or activated.

## 1. Already exists (reusable)
- One codebase / one database; separate entrances `/client`, `/stgl`, `/super-admin`; independent staff and client sessions (`src/lib/client-auth.ts`, `StaffGuard`).
- Client sign-in, password reset, invitation acceptance (`/invite`), invitation manager for staff and client admins (`create_user_invitation`, `list_org_invitations`, `revoke_user_invitation`).
- Client app: breakdown reporting with media (`report_breakdown`, `breakdown-media`), ticket list/detail, repair approval (`approve_repair_card`), printable job card, maintenance schedule (`list_equipment_maintenance_schedule`), people page.
- Staff: live jobs, inventory, orders, Equipment & ZMA, maintenance calendar, notification inbox, company details, drawn signatures.
- Technician and Yalelo Android flavors built from one codebase (`CAP_FLAVOR`); email/push outbox dispatcher.

## 2. Partially implemented
- **Dedicated client portals:** `/client` is one shared entrance, not `/client/{slug}`. Branding is a fixed Yalelo logo and title. No use yet of `get_client_portal_access` / `get_client_portal_configuration`.
- **Client 360:** `/clients` and `/clients/$id` exist but read demo data (`src/data/clients.ts`, local store). Equipment, compliance, schedule, breakdown and job-card data are live elsewhere and can be composed into the profile; commercial records (contracts, quotations, invoices, payments) are demo-only.
- **People and access:** invitations live; departments/roles configuration screens (`/permissions`, `/team`) are demo.
- **Dashboards / knowledge base:** demo data. **Financials:** live screens since 2026-12-17 (see 10-financials.md; migrations 0013–0015 not yet applied).

## 3. Remains to be developed
- PORTAL-02-D: `/client/$slug` entrance, per-organization branding from configuration, activation enforcement, portal configuration screen in Clients, removal of the company picker.
- CLIENT-360-A/B/C: live company profile, branches, bulk import of equipment / ZMA certificates / service history, invite-and-link to existing organization.
- PORTAL-03-A/B/C: public customer registration, company claim with approval, duplicate prevention, public STGL APK (third Capacitor flavor).
- Equipment upload/import/transfer/completion screens; live dashboards; financial, HR and ERP modules.

## 4. Conflicts and security concerns
1. **Company picker at `/client`** — an account linked to several organizations is shown a company list after sign-in. Conflicts with "no directory of other customers"; must be replaced by slug-scoped access in PORTAL-02-D.
2. **Yalelo hardcoded in shared paths** — `/client` logo/title/metadata, splash brand chosen by name match, push routing in `dispatch.server.ts` (organization found by name, only `stgl`/`yalelo` apps), `pushAppFor`, `YALELO_ADMIN_EMAIL_` allowlist prefix. All need to become organization-configuration driven. Per-client APK package names remain legitimately per-client.
3. **Two access functions** — frontend uses `get_portal_access`; dedicated portals must switch to `get_client_portal_access` without removing the preserved function. Generated types need refreshing once the database is running (platform-generated, not hand-edited).
4. **Open self-signup at `/client`** — creates an account with no access (safe today), but with dedicated portals it should be invitation-only; public signup belongs to the PORTAL-03 public app.
5. **Demo Clients section** allows local create/delete that never reaches the database — must not be treated as operational records; replace, do not sync.
6. **Temporary agent test account** still holds STGL Owner and Super Admin access — remove as soon as the database is running.
7. **Hosted database paused** — nothing signed-in can be verified until Cloud credits are added and it is resumed.
