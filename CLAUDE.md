# Spruceland IQ — instructions for Claude working in this repo

Read `docs/backend-implementation/00-tracker.md` and `docs/build-status.md` first in any session — they are the
authoritative record of what is installed, tested and pending. `roadmap.md` links to both. Several other docs
(`docs/architecture.md`, `docs/domain-model.md`, `docs/access-matrix.md`, `docs/backend-contract.md`,
`docs/README.md`) describe an earlier pre-backend phase and are stale/aspirational in places — they record
original design intent, not current status. Where they conflict with the tracker, the tracker wins. The active
build plan is `docs/remaining-build-plan-2026-12-16.md` (supersedes `mvp-build-plan-2026-12-15.md`); keep it updated as work lands instead of letting it drift like
the older docs did.

## What this is
Spruceland Operations Hub ("Spruceland IQ") — an enterprise ops app for Spruceland Technologies Group (scale/
weighbridge service, Lusaka/Ndola) and its client Yalelo. Staff console + client portal + two Android app
flavors (Technician, Yalelo) from one codebase. North star: client stores get their broken scales and
weighbridges working again, measured by breakdown tickets signed off by the client as resolved each week.

## Stack
TanStack Start (React) + Vite + Tailwind + shadcn/ui, on Bun. Backend is Supabase (Postgres) via Lovable Cloud —
auth, RLS, SQL functions, storage, cron. Drizzle is configured but `drizzle/schema.ts` is intentionally blank;
the real schema lives in `drizzle/migrations/*.sql` and in the database itself. `src/integrations/supabase/types.ts`
is the last-generated snapshot of the live schema (6,400+ lines) — treat it as authoritative for table/function
shapes until it's regenerated against a running database. Capacitor wraps the web build for Android
(`CAP_FLAVOR` picks technician vs yalelo); no iOS target. Resend for email, OneSignal for push.

## Current blocker: the hosted database is paused
The project's Lovable Cloud / Supabase database is paused (workspace out of Cloud credits). Until credits are
added and it's resumed:
- Nothing that needs a live query can be verified: sign-in, RPC calls, saves, email/push delivery, RLS behavior.
- Do NOT claim something is "tested" or "working" based on code compiling or a mocked dry run. Follow the
  project's existing convention: unit tests, signed-out/static browser checks, and **mocked-network** dry runs
  are fine and expected; label them as such, exactly like `docs/build-status.md` does. Real acceptance waits for
  the resume.
- We are explicitly NOT standing up a separate dev/staging Supabase project right now (owner's call, 2026-12-15).
  Keep building against this one project's schema/contracts; the dev/staging/prod split is a later, separate step.
- New SQL (migrations, functions) gets written and committed as numbered Drizzle migration files
  (`drizzle/migrations/000N_description.sql`) but is NOT applied anywhere until the owner says the database is
  back and gives the go-ahead. Don't invent a function's contract — if an existing function's row/parameter
  shape isn't documented in this repo, say so and block on it rather than guessing (this has bitten the project
  before: bulk equipment import was deliberately left unbuilt for exactly this reason).

### Uncertain features: the rule
Authoring a *new* function is fine; guessing an *existing* one's undocumented contract is not.
Concretely, when something isn't certain:
1. **Existing function, undocumented shape** — don't guess a write against it. Either block and say
   so (bulk import), or, if the uncertainty is read-only, handle it defensively so a different shape
   degrades instead of silently showing nothing (`EquipmentConfiguration` matches its sections by
   row shape rather than by key name).
2. **Missing function entirely** — author it as a new numbered migration following the shipped
   conventions (SECURITY DEFINER, `search_path=''`, caller checked with the existing permission
   helpers, no table grants, EXECUTE revoked from PUBLIC/anon), and have the UI detect its absence
   (`isMissingFunction` in `src/lib/live/org-admin.ts`) and show a setup notice, not an error.
3. **A guess that can't be avoided** — only take it when a wrong guess fails loudly on the call
   rather than writing bad data, comment it at the call site, and list it in `build-status.md` as
   needing confirmation once the database runs.
4. **Deletes** — nothing hard-deletes. Records are deactivated, suspended or archived so the audit
   trail stays intact (owner's decision, 2026-12-16). Don't add new destructive deletes.
5. **Genuinely ambiguous product decisions** — ask the owner rather than quietly picking for them.

## Standing gates (carried over from the tracker — do not violate without explicit owner approval)
- No ad-hoc/independent migrations outside the agreed build-plan sequence; no edits to already-validated SQL
  functions (append a new revision/function instead of rewriting one that's shipped).
- Corporate client portals (`/client/{slug}` activation) stay inactive until explicitly turned on.
- The maintenance calendar automation/scheduler stays disabled until explicitly approved.
- No mock/demo/sample data standing in for operational data in any screen that reads as "live" — see
  `docs/backend-implementation/09-portal-client360-reconciliation.md` section 2 for the current list of screens
  still on demo data (Client 360, team/permissions, knowledge base, financials, dashboards).
- Keep `breakdown_email_drafts` staff-owned and untouched by any automated delivery code.
- Keep client, staff and Super Admin sessions/routes independent; don't blur portal boundaries as a shortcut.
- Every operational table stays function-only (RLS on, no table grants); every exposed function checks the
  caller (`is_active_user`, `has_org_permission`, location scope). Don't add a table grant to save a step.
- Append-only stays append-only: job cards, stock movements, verifications, audit logs are new revisions, never
  overwritten rows.

## Git / Lovable sync
This repo is connected to Lovable — commits pushed to `main` sync back into the Lovable editor. Per `AGENTS.md`:
never force-push, rebase, amend or squash already-pushed commits (it rewrites Lovable's project history and the
owner loses history). Keep `main` in a working, buildable state at all times — run the lint/test/build checks
below before pushing, and prefer smaller verified commits over one large unverified one.

## Local verification (no live DB required)
- `bun install` then `bun run lint` and `bun run build` (and `bun run build:technician` / `build:yalelo` when
  touching Capacitor/flavor-specific code) to make sure the app still type-checks and compiles statically.
- `bunx vitest run` for the unit suite (currently 73+ tests across ticket workflow, audit, portal-repo, leadership
  policy, etc.) — add tests alongside new repository/validation logic rather than only adding UI.
- Browser acceptance against a mocked network (as already done for the Dec 15 client-portal work) is the
  reasonable ceiling while the database is paused — don't skip it just because real accounts aren't available.

## Where things live
- `src/routes/_app.*` — internal STGL staff/owner console (`/stgl` entrance). `src/routes/client_.*` — client
  portal. `src/routes/super-admin.tsx` — Super Admin. `src/routes/api/public/*` — TanStack server routes used in
  place of Supabase Edge Functions (see AGENTS.md: this project uses the supported Worker runtime + the existing
  generated privileged client, not new Edge Functions).
- `src/lib/live/api.ts` — the real backend-wired adapter pattern for "live" screens. `src/repositories/
  portal-repo.ts` — ticket persistence adapter. New backend-wired screens should follow these patterns, not
  reinvent a new adapter shape.
- `src/data/*.ts` — demo/sample data modules. Each remaining consumer of these needs to move to a live
  adapter + real RPC before it counts as done; don't delete the demo module until nothing imports it (some are
  still useful as dev-only fixtures per `docs/architecture.md`'s "move mock fixtures into development-only
  builds" guidance).
- `docs/backend-implementation/0N-*.md` — per-stage build/verification records; update the relevant one (or add
  the next-numbered doc) when a stage's status changes, rather than only editing the tracker summary.

## Reporting status
Follow the project's own established format in `docs/build-status.md` and `00-tracker.md` (Installed / Tested /
Pending, with the evidence named) when you report progress — it's what lets the owner tell real progress from
narration across a database outage, and it's what every prior session has done.
