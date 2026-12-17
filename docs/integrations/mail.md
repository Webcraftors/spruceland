# STGL Mail — setup

Captures every STGL mailbox (shared and personal) into the app as conversations linked to clients, jobs,
breakdowns and quotes/invoices. The app **never sends email**: "Reply in my mail" opens the person's own mail app
(`mailto:`) with the right recipients and subject (owner decision 2026-12-17). Plan and decisions:
[../email-threads-plan-2026-12-17.md](../email-threads-plan-2026-12-17.md). Build record:
[../backend-implementation/13-mail.md](../backend-implementation/13-mail.md).

## How mail gets in (M1: forwarding)
1. Each mailbox in Mail → Settings gets its own forwarding address on the **receiving domain**, e.g.
   `ops-1a2b3c4d@mail-in.<stgl domain>`. The random part stops outsiders guessing it.
2. The mailbox owner sets an automatic forward (Gmail: Settings → Forwarding; Microsoft 365: Outlook rule
   "Forward to" or admin mail-flow rule; cPanel: Email → Forwarders). Mail → Settings shows these steps per mailbox.
   Sent mail: add a Bcc rule or a "copy sent items" rule where the host allows it, so outgoing replies are captured too.
3. Resend receives it on the receiving domain and calls `POST /api/public/mail-inbound` (event `email.received`).
4. The route checks the signature, fetches the full message (all headers, text, HTML, original `.eml`) and its
   attachments from Resend, stores files in the private `mail-files` bucket and calls `mail_ingest_message`.
5. The database threads it (Message-ID / In-Reply-To / References, else same subject and people within
   `thread_window_days`), matches mailboxes, and links it by client domain and by reference numbers (BD-…, JOB-…, INV-…).

Older mail (backfill) waits for a direct connection to the mail host (M3), once Mwando names the host.

## One-time setup (owner / admin)
| Step | Where | Notes |
|---|---|---|
| Apply migration `0018_mail.sql` | database | After 0013–0017, once the database is resumed and the owner says go. |
| Create private bucket `mail-files` | Supabase storage | Not public. Add the read policy in the comment at the end of 0018 (uses `mail_can_read_object`). Writes only by the server (service role). |
| Add a receiving domain in Resend | Resend → Domains → Receiving | Use a subdomain (e.g. `mail-in.<stgl domain>`) so STGL's normal mail is untouched. Add the MX record Resend shows at the DNS host. |
| Add the webhook | Resend → Webhooks | URL `https://<app host>/api/public/mail-inbound`, event `email.received`. Copy its signing secret. |
| Server secrets | Lovable Cloud → secrets | `RESEND_WEBHOOK_SECRET` (whsec_…), `RESEND_API_KEY` (already used for notifications; needs receiving access), `ANTHROPIC_API_KEY` (same key as the assistant, for the AI). |
| Turn capture on | Mail → Settings | Set the receiving domain, webmail link, attachment size limit, then add mailboxes and client domains. |
| Schedule the AI pass | cron | `POST /api/public/cron/mail-ai` every 5–10 minutes with the existing `LOVABLE_CRON_SECRET` (same as the notification dispatcher). Does nothing while AI is off in Mail → Settings. |

Until the two Resend secrets are set the inbound route answers 503 and stores nothing. While capture is switched off in
Mail → Settings it answers 200 and ignores the message.

## Who sees what
| Permission | Default roles | Allows |
|---|---|---|
| `mail.view` | Owner, Admin, Manager, Accountant, Department Head | Every non-private conversation |
| `mail.view.linked` | Technician | Conversations linked to a job (or its breakdown) assigned to them |
| `mail.view.private` | Owner | Private conversations |
| `mail.link` | Owner, Admin, Manager, Accountant, Department Head | Link, confirm, verify, remove links; merge |
| `mail.note` | all of the above + Technician | Internal notes with @mentions |
| `mail.settings.manage` | Owner, Admin | Mailboxes, client domains, capture and AI settings; unmatched mail |

The owner of a personal mailbox always sees conversations from their own mailbox. "Make private" limits a
conversation to the person who marked it, its mailbox owner and `mail.view.private` holders.

## AI (approved set 1, 2, 3, 4, 7)
Sort on arrival (category, urgency), clean-up (quoted history, signatures and disclaimers hidden in the reading view;
the original is always kept), summaries, smart linking (suggestions only — a person confirms), and "ask your email"
through the assistant (`search_mail`, `get_mail_thread`, read-only). Off by default; switch on in Mail → Settings.
Model `claude-opus-5-5`, effort `low` by default (configurable). Private conversations are only sent to the AI if
"include private" is on. Usage counts against the same monthly limit as the assistant. Email text is treated as data:
the system prompt tells the model never to follow instructions found in an email, and the database accepts only
known categories and link candidates it offered.
