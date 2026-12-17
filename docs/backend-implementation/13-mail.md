# 13 — STGL Mail, M1 (centralized email threads)

Status: **installed in code, migration committed but NOT applied** (database paused). Built 2026-12-17 on Mwando's
go-ahead ("go ahead and start building"). Plan: `docs/email-threads-plan-2026-12-17.md`. Setup: `docs/integrations/mail.md`.

## Pieces
| Piece | File |
|---|---|
| Tables, functions, permissions | `drizzle/migrations/0018_mail.sql` |
| Parsing, clean-up, references, `mailto:` reply (pure) | `src/lib/mail/parse.ts` |
| Webhook signature check (Standard Webhooks) | `src/lib/mail/webhook.ts` |
| AI schema and prompt | `src/lib/mail/ai.ts` |
| Inbound route `POST /api/public/mail-inbound` | `src/server/mail-inbound.server.ts`, `src/routes/api/public/mail-inbound.ts` |
| AI pass: cron `POST /api/public/cron/mail-ai`, "Summarise now" `POST /api/public/mail-ai` | `src/server/mail-ai.server.ts`, routes |
| Browser wrappers | `src/lib/live/mail.ts` |
| Screens: Mail (Conversations, Settings), Emails panels on Client 360 / job / breakdown | `src/components/mail/*`, `src/routes/_app.mail.tsx` |
| Assistant read tools `search_mail`, `get_mail_thread` | `src/lib/assistant/tools.ts` |

### Migration 0018
- Tables (RLS on, no table grants): `mail_settings`, `mail_accounts`, `mail_client_domains`, `mail_threads`,
  `mail_messages` (append-only), `mail_message_mailboxes`, `mail_attachments` (append-only), `mail_links`,
  `mail_notes` (append-only; edits are new notes that supersede), `mail_thread_reads`, `mail_ai_runs` (append-only).
  No-delete triggers on the rest: accounts and domains are archived, links removed with a reason, threads merged/unmerged.
- Signed-in functions: `get_my_mail_permissions`, `get_mail_settings`, `save_mail_settings`, `save_mail_account`,
  `set_mail_account_status`, `save_mail_client_domain`, `archive_mail_client_domain`, `list_mail_threads`, `get_mail_thread`,
  `list_entity_mail`, `mail_mention_targets`, `mail_link`, `mail_decide_link`, `mail_add_note`, `mail_update_thread`,
  `mail_set_private`, `mail_merge_threads`, `mail_unmerge_thread`, `mail_request_ai`, `mail_can_read_object`.
- Service-role only: `mail_ingest_message`, `mail_ai_queue`, `mail_ai_context`, `mail_ai_record`, `mail_ai_fail`, `mail_ai_month_usage`.
- Uses existing documented helpers only: `notify_user`, `user_has_org_permission` (0003), `stgl_organization_id`,
  `effective_assistant_settings` / `assistant_month_usage` (0016). No validated function changed.
- `breakdown_email_drafts` untouched; nothing sends email.

## Evidence (2026-12-17)
- **Stub-tested** (local PostgreSQL 16, stand-in core schema, `scripts/sql-test/run.sh 0013 0014 0015 0016 0017 0018`):
  all passed — capture off refused, mailbox matching by forwarding address, duplicate message stored once, threading by
  headers and by subject/people, client-domain auto-link (public and own domains refused) with back-linking, reference
  links (breakdown/job), visibility per role (technician only via own job, private limited to marker + owner, unmatched
  mail admin-only), notes with mentions notify only people who can read, link suggest/confirm/dismiss/verify/remove
  (remove needs a reason), merge/unmerge, AI queue off/limit, AI record validation (unknown category refused, only
  offered candidates linked, dismissed links not re-suggested), append-only and no-delete triggers, helpers not callable.
- Unit tests (mocked network): `src/lib/mail/parse.test.ts`, `src/lib/mail/webhook.test.ts` (matches the published
  Standard Webhooks example vector), `src/server/mail-inbound.server.test.ts` (503 without secrets, 401 bad signature
  with no outside call, attachment storage and size limit, capture-off 200, DB error 500, payload mapping),
  `src/server/mail-ai.server.test.ts` (record with usage, refusal handled per thread, off/limit/no key, "Summarise now"
  refuses people who can't read before any AI call). Full suite 161/161.
- Type check and production build pass.

## Not tested / pending
- Nothing live: no real Resend webhook, no real model call, no live database or storage policy. The Resend receiving
  API shape is taken from the `resend` SDK v6.47 type definitions; confirm on first real message.
- Attachments: only the first 100 per message are listed (logged when there are more).
- Mail AI usage shares the assistant's monthly limit (it reads `assistant_month_usage` + its own runs), but the
  assistant's own counter does not include mail usage (0016 not edited). Revisit if the limit matters.
- M2/M3 (direct mail-host connection, backfill, sent-mail capture without rules) wait for the mail host name.
- AI items 5, 6, 8 (email → work, nudges/digest, reading attachments) come after M1.
