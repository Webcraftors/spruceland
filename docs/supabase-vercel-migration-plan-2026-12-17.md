# Move Spruceland IQ off Lovable Cloud: own Supabase + Vercel (plan, 2026-12-17)

Status: **PLAN ONLY, awaiting owner approval.** Nothing has been created, applied or moved.
Replaces Phase 8 of `remaining-build-plan-2026-12-16.md` (three environments → two).

Owner decision (Mwando, 2026-12-17): leave Lovable Cloud (paused, no credits) for the owner's own Supabase
under the **AfriTech Systems Limited** account, host on **Vercel**, and run **two** environments:
**Dev/Staging** and **Prod**. Goal: full end-to-end testing before go-live.

## 1. What I checked (read only)

| Check | Result |
|---|---|
| Supabase account reachable from here | Org "AfriTech Systems Limited" with one existing project, `zsms-dev` (another app). Nothing touched. Owner to confirm this is the right org. |
| Lovable Cloud database | Project "Remix of Spruceland Operations Hub": database enabled but **paused** (`database_paused`). No query ran. |
| Can the repo rebuild the database from scratch? | **No.** The live DB has 72 tables and ~254 functions (per `types.ts`). Repo migrations create only 18 of those tables and ~65 functions; the other 54 tables and ~189 functions (organizations, profiles, roles, permissions, members, equipment, maintenance calendar, invitations, audit_logs, leadership...) was applied by hand before `drizzle/migrations` existed. `01-database-foundation.md` already says: do not rebuild from repo migrations alone. |
| Hosting | Build uses `@lovable.dev/vite-tanstack-config`, whose Nitro step targets **Cloudflare** by default. Vercel needs the Nitro `vercel` preset. |
| Server env vars in code | `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `LOVABLE_CRON_SECRET(_PREVIOUS)`, `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `ANTHROPIC_API_KEY`, `SAGE_ZA_*`, `PROVISION_LEADERSHIP_ALLOWED_ORIGINS` (+ mail: `RESEND_WEBHOOK_SECRET`, PR 1). |

## 2. The one hard blocker: the baseline lives only inside the paused database

The schema for the hand-applied core (and every function body we must not guess) exists nowhere else. So the
move **needs Lovable Cloud resumed once**, briefly, to take the export. Guessing the core schema from
`types.ts` is ruled out by the project rules (function bodies, RLS policies and permission checks aren't in it).

Recommended: add the smallest Lovable credit top-up that resumes Cloud, then in one sitting:
1. Lovable → More → Database → Manage → Settings → **Export project data** (data).
2. Full **schema** dump (tables, functions, RLS policies, triggers, grants, storage policies, cron jobs). Lovable
   gives no direct DB URL, so this is done either by asking Lovable's agent to produce a complete schema SQL file
   into the repo, or with a short-lived, key-protected bridge function that hands the DB URL to `pg_dump`
   (removed and secrets rotated straight after). Owner picks; I recommend the bridge + `pg_dump` because it is
   exact and also carries `auth.users` (so nobody has to reset a password).
3. Copy storage buckets: `equipment-documents`, `breakdown-media` (+ any others found).
4. Let Cloud pause again. From then on Lovable Cloud is frozen as a read-only fallback, not deleted.

If there is **no real operational data yet** (only test accounts), we skip data and auth users and take schema only.

## 3. Target setup

| | Dev/Staging | Prod |
|---|---|---|
| Supabase project | `spruceland-staging` | `spruceland-prod` |
| Data | Schema + seed/test accounts only (no real NRC/client data) | Schema + exported real data |
| Vercel | Preview + `staging` branch deploys, own env vars | `main` production deploy, own env vars |
| Region | Same region for DB and Vercel functions (e.g. eu-west / Frankfurt; nearest to Zambia both offer) | same |
| Secrets | Test keys (Resend test domain, Sage test company, OneSignal test app) | Live keys |

Migrations flow one way: write → apply to **staging** → E2E acceptance → apply the same file to **prod**.
Committed-not-applied rule stays until the owner OKs each apply.

Scheduled jobs (notification dispatch, Sage sync, mail AI): run from **Supabase `pg_cron` + `pg_net`** calling the
Vercel routes with a shared secret. Works on every plan; Vercel Hobby only allows daily cron.

## 4. Steps (each gated)

| # | Step | Who | Gate |
|---|---|---|---|
| 0 | Approve this plan, billing choice, which Supabase org | Owner | — |
| 1 | Code prep on a branch: Nitro `vercel` preset (keep Lovable build working), rename `LOVABLE_CRON_SECRET` → `CRON_SECRET` with fallback, `vercel.json`, env-var matrix doc, `scripts/db/` dump/restore/apply scripts, Android `SITE` per flavor from env | Me | Reversible; PR, verified with tsc/build/vitest |
| 2 | Top up Lovable, resume Cloud, export schema + data + storage | Owner resumes; I run the export | Owner go-ahead |
| 3 | Create `spruceland-staging` and `spruceland-prod` in the AfriTech org | Me (Supabase connector) | Owner go-ahead (costs money) |
| 4 | Restore baseline into staging; apply 0010 → 0019 (+0018 mail once PR 1 merges); buckets, storage policies, auth settings (site URL, redirect URLs, Resend SMTP), cron | Me | Owner go-ahead |
| 5 | Regenerate `types.ts` from staging; confirm the flagged guesses in `build-status.md` | Me | — |
| 6 | Vercel project from the GitHub repo, staging env vars, deploy; run the full E2E acceptance list (sign-in per portal, RLS matrix, saves, email, push, Sage test company, assistant) | Owner creates Vercel project / adds keys; I run tests | — |
| 7 | Restore baseline + real data into prod; apply the same migrations; prod env vars; short freeze; cut over DNS | Me + owner | Owner go-ahead |
| 8 | Rebuild both Android APKs against the new prod URL (Capacitor `server.url` changes) | Me (CI) | — |

## 5. Costs (from vendor pricing pages, 2026-12)

- **Supabase Free**: 2 active projects per org, paused after 1 week idle, no backups. The org already uses one
  free slot for `zsms-dev`. Fine for staging only if you accept the weekly pause.
- **Supabase Pro**: from $25/month per org, includes $10 compute (one Micro project); each extra project ~$10/month.
  Daily backups kept 7 days. Recommended for **prod** at least.
- **Vercel Hobby** is free but for personal, non-commercial use; **Pro** is $20/user/month. A company app should be on Pro.
- Rough total recommended: Supabase Pro with prod + staging ≈ $35/month, Vercel Pro ≈ $20/month.

## 6. Risks and how they're handled

- Lovable editor: once the app runs on our own Supabase, Lovable's preview keeps pointing at the paused Cloud.
  Keep Git sync if useful for UI edits, but the repo + Vercel become the source of truth; Lovable's agent must not
  write migrations.
- `@lovable.dev/vite-tanstack-config` may not expose the Nitro preset; fallback is to build with the standard
  TanStack Start + Nitro config (verified locally before any switch).
- No hard deletes: the Lovable Cloud project is left paused, not deleted.
- Supabase new projects run Postgres 17; the dump is restored with matching tooling and checked with the advisors.

## 7. Needed from the owner

1. Confirm the Supabase org (AfriTech Systems Limited, the one with `zsms-dev`?) and choose billing (Pro for prod; staging Pro or Free).
2. A Vercel account/team for AfriTech, with the GitHub repo imported (or invite me via a connector), and Pro if commercial.
3. A small Lovable credit top-up to resume Cloud once for the export, and whether any real data must move.
4. Domains for prod and staging (e.g. `app.` and `staging.` on the company domain).
5. Live and test keys per environment: Resend, OneSignal, Anthropic, Sage.
