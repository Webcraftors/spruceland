# 15. Help Centre (Part 1: guides)

Built 2026-12-31. No database, no migration, no AI. Works with zero AI credits.

## Installed
- Structured guides (typed objects, not markdown) in `src/lib/help/guides/`, one file per role or portal.
- A Help button in the staff header and in the client portal. It opens the guide for the current screen in a side
  panel, so a half-filled form is not lost. Matching is by route and tab.
- Searchable help centres at `/help` (staff) and `/client/app/help` (client), with a page per guide.
- `/support`: signed-out help with signing in. It shows no contact details because none have been supplied.
- Client and signed-out pages never import the staff guide files.

## Rules for whoever changes a screen
- `**Label**` in a guide means the exact words on screen. `src/lib/help/help.test.ts` fails when a screen or tab has
  no guide, when a guide names a label or link that does not exist, or when a guide is too thin.
- `src/lib/help/pending.ts` lists migrations not applied yet. Guides that depend on one show "Not switched on yet".
  Delete a migration's line when it has been applied.
- New screens in the open mail and assistant pull requests need guides once merged; the test will say so.

## Tested (no live database)
- Type check, build and the full unit suite.
- Trials: renaming a button, paraphrasing one in a guide, and adding a screen without a guide each fail the test.
- Mocked-network browser run, `scripts/e2e/mocked-help.cjs`, 10/10 steps: signed out, technician, owner and client,
  at phone and desktop size. All data was made up. This proves nothing about live sign-in or permissions.

## Pending
- Part 2, waiting for the owner's go: support questions and answers, "Was this useful?", the staff support view and
  the support contact row.
- Live check once the database is back.

## App gaps found while writing (guides do not describe these as working)
- No screen registers a new scale, though the client form tells people to ask for that under Equipment & ZMA.
- No button assigns a technician or changes a breakdown's priority; only the assistant can.
- Job rows do not link to job details. The "/" search shortcut is shown but not wired.
- Settings: Email notifications and Compact density do nothing, and Display name is not saved to the account.
- The Lusaka/Ndola selector changes a label and filters nothing.
