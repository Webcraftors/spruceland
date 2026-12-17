# Centralized email threads ("STGL Mail") — plan

Status: **plan only, not approved, nothing built.** Written 2026-12-17 for Mwando. WhatsApp and SMS are later
phases and are only designed-for here, not planned in detail. Nothing in this plan changes the standing gates in
`CLAUDE.md` (no hard deletes, function-only tables, migrations committed but not applied until the database is
back, `breakdown_email_drafts` stays staff-owned and untouched).

## 1. What it is, in one paragraph
Every email that reaches or leaves an STGL professional mailbox (sales@, service@, a technician's own address, the
owner's) is copied into the app. The app groups messages into **conversations (threads)**, keeps the full envelope
(From, To, Cc, Reply-To, Bcc where it can be known, Message-ID, dates, attachments), and lets staff **link** each
conversation to a client, a site/store, a piece of equipment, a breakdown ticket, a job card, a quote or an invoice.
Linking works three ways: automatically (the sender's address or domain belongs to a client contact; the subject or
body quotes a ticket/quote/invoice number), by an **@mention** typed in an internal note (`@Yalelo`, `@JOB-0142`,
`@INV-00057`), or by hand. The client's 360 page, the ticket and the job then show "Emails" alongside their history,
so anyone with the right permission can see what was said, by whom and what happened next.

## 2. How mail gets into the app (connection options)
The app should support more than one source, chosen per mailbox in Settings → Email (configurable, not hardcoded).
Which one STGL uses depends on where their mail is hosted (question Q1).

| Option | Best when STGL uses | How it works | Sees sent mail? | Effort |
|---|---|---|---|---|
| **A. Google Workspace** | Gmail on their own domain | One Google Cloud service account with domain-wide delegation, read-only Gmail scope, limited to the mailboxes listed in Settings. Gmail push ("watch") notifies our server route on each change; we fetch the message by the history id. | Yes (Sent label) | Medium |
| **B. Microsoft 365** | Outlook/Exchange Online | One Entra ID app registration with `Mail.Read` application permission, restricted to chosen mailboxes with an Exchange application access policy. Microsoft Graph change notifications call our route; we fetch the message. | Yes (Sent Items) | Medium |
| **C. IMAP (cPanel, Zoho, Afrihost, any host)** | Mail from their web host | Each mailbox's IMAP server/user/app-password stored as a server secret; a cron route polls INBOX and Sent every few minutes using UID and Message-ID to avoid duplicates. | Yes (Sent folder) | Medium, slower (polling) |
| **D. Forwarding / BCC copy** | Anything, as a quick start | A receiving address on an STGL subdomain (e.g. `inbox@mail.stgl…`) via Resend Receiving, which STGL already uses for sending. Mailbox owners set an auto-forward rule, and staff Bcc it on outgoing mail. Resend calls our route with an `email.received` webhook; we fetch the content and attachments through Resend's API. | Only if staff Bcc it | Low |

Recommendation: **build D first** (fast, works with any host, no admin consent needed), then add whichever of A/B/C
matches STGL's host for complete, automatic capture including sent mail. D stays useful afterwards for one-off
external addresses. All four feed the same ingestion function, so the rest of the feature does not change.

Notes that apply to every option:
- **Bcc** is only knowable for mail STGL *sent* (the copy in Sent shows it) or when an STGL mailbox was itself the
  Bcc'd recipient (we record "received as Bcc" from the delivery envelope). Other people's Bcc lists on incoming
  mail are invisible by design of email; the plan does not pretend otherwise.
- Read-only first. Mailbox credentials/keys live in server secrets, never in the database or the browser.
- Personal mail: STGL decides per mailbox whether it is captured (Q3). Messages can be marked **private** so
  only the mailbox owner and Owner role see them; a message is never deleted, only hidden/archived.

## 3. Threading and linking
- **Threading:** group by `In-Reply-To` / `References` headers first, provider thread id second (Gmail threadId,
  Graph conversationId), normalised subject + participants within a time window last. Staff can split or merge
  threads; both are logged, nothing is rewritten.
- **Automatic links** (each suggestion shows why, and can be confirmed or removed; removals are logged):
  - sender/recipient address matches a client contact or a client's configured email domain → client;
  - a reference pattern in subject/body matches a ticket, job, quote, invoice, credit note or equipment serial
    number → that record. Patterns come from the numbering settings already built in Phase 1, so they stay
    configurable;
  - replies to emails the app itself sent (quotes, invoices, breakdown notices via Resend) carry our own
    Message-ID, so they link back exactly.
- **@mentions:** in an internal note on a thread, `@` opens a picker over clients, sites, equipment, tickets, jobs,
  quotes, invoices and staff. Mentioning staff notifies them (in-app + push via the existing notification
  dispatch). Mentions never go out by email; notes are internal.
- **Optional AI help (later):** the assistant built in Phase 4 can summarise a thread and *suggest* links or a new
  breakdown ticket; per the project rule it always asks before creating or changing anything.

## 4. What people see
- **Mail** section in the staff console: shared inbox list (filters: mailbox, client, linked/unlinked, assigned
  to, status open/waiting/done, has attachment), thread view with full headers on demand, attachments, internal
  notes, links panel, assignee and status.
- **"Emails" tab** on Client 360, ticket, job card, quote and invoice pages, showing linked threads.
- **Technician app:** read-only list of threads linked to their own jobs, if permitted (Q5).
- **Client portal:** nothing in the first version. Clients never see internal mail or notes.
- **Replying from the app** is phase M3 (below): it needs send permission on the mailbox so replies come from the
  real address and land in its Sent folder; Resend can't send as a Google/Microsoft mailbox.

## 5. Permissions (new, configurable per role like the finance ones)
| Permission | Default roles | Lets you |
|---|---|---|
| `mail.view.shared` | Owner, Admin, Accountant, Manager | Read threads from shared mailboxes (sales@, service@ …) |
| `mail.view.all` | Owner | Read every captured mailbox, including other staff's own |
| `mail.view.linked` | Technician | Read only threads linked to jobs/tickets they are assigned to |
| `mail.link` | Owner, Admin, Manager | Link/unlink, assign, change status, split/merge |
| `mail.note` | everyone who can view | Add internal notes and @mentions |
| `mail.reply` | Owner, Admin (M3) | Reply/send from the app |
| `mail.settings.manage` | Owner, Admin | Add/pause/archive mailboxes, rules, domains, retention |

A staff member always sees their own mailbox. Private messages are visible only to the owner of the mailbox and
`mail.view.all`. Finance-linked threads still respect `finance.documents.view`.

## 6. Data model (new migration, design only)
All tables RLS on, no grants, reached only through SECURITY DEFINER functions with `search_path=''`, the caller
checked with `is_active_user` / `has_org_permission`; EXECUTE revoked from PUBLIC/anon.
- `mail_accounts` — mailbox address, source type (google/microsoft/imap/forward), display name, shared/personal,
  capture on/off, `archived_at`. Secrets referenced by name only.
- `mail_threads` — subject, participants, first/last message time, status, assignee, `archived_at`.
- `mail_messages` — **append-only**: message-id, in-reply-to, references, from, to, cc, bcc (when known),
  reply-to, sent/received time, mailbox, direction, text + sanitised HTML body, private flag, raw-source storage
  path, provider ids. Unique on (mailbox, message-id) so re-delivery is harmless.
- `mail_attachments` — file name, type, size, hash, storage path (private storage bucket, same pattern as equipment
  documents).
- `mail_links` — thread/message → entity type + id, how it was made (auto rule / mention / manual / reply), who,
  when, `removed_at` (never deleted).
- `mail_notes` — internal notes with mentions, append-only (edits are new revisions).
- `mail_rules` — configurable auto-link rules (client email domains, reference patterns, mailbox → default
  assignee).
- `mail_sync_state` — per-mailbox cursor (Gmail historyId, Graph subscription + delta link, IMAP UIDVALIDITY/UID).
- Every link, unlink, status change, split/merge, private flag and setting change writes to the existing audit log.

Server routes (TanStack server routes, same as Sage/finance, no Edge Functions):
`/api/public/mail-inbound` (Resend webhook, signature-verified), `/api/public/mail-google`,
`/api/public/mail-microsoft` (validation handshake + notifications), and a cron route for IMAP polling and for
renewing Gmail watches / Graph subscriptions, which expire after a few days.

## 7. Build phases
- **M1 — Capture and read (forwarding first):** migration, Settings → Email, Resend receiving route, threading,
  auto-link by contact/domain/reference, Mail screen, Emails tab on Client 360/ticket/job/quote/invoice,
  permissions. Unit tests for parsing, threading and link rules; mocked-network dry runs. Real acceptance after
  the database resumes.
- **M2 — Direct mailbox connection:** Google, Microsoft or IMAP connector for STGL's host (sent mail included),
  backfill of the last N days (configurable), @mentions with notifications, assign/status, split/merge.
- **M3 — Reply and act:** reply/forward from the app through the mailbox's own provider, "create breakdown ticket
  from this email", assistant summaries and link suggestions (confirm-before-write).
- **Later — WhatsApp and SMS:** the same `threads / messages / links` shape gets a `channel` column so WhatsApp
  Business and SMS conversations show in the same timeline. Not designed in detail yet.

## 8. Things that need outside accounts or the database
- The live database (paused) for any real save, read or permission check.
- Access to STGL's mail admin console (Google Workspace super admin, Microsoft 365 global admin, or cPanel/IMAP
  passwords) to grant read access. Mwando/STGL do this; nothing is guessed.
- A DNS change for the forwarding subdomain (MX records for Resend Receiving).
- STGL sign-off under Zambia's Data Protection Act (2021) on capturing staff mailboxes (Q3, Q7).

## 9. Questions for Mwando / STGL
1. **Where is STGL's email hosted?** Google Workspace, Microsoft 365, or their web host (cPanel/Zoho/other)? If
   unsure, send the domain and I can tell from its MX records.
2. **Which mailboxes are in scope?** Only shared ones (sales@, service@, accounts@) or every staff member's own
   mailbox too?
3. **Personal mail:** if staff mailboxes are captured, may staff mark a message private, and who besides the
   mailbox owner may still see it (Owner only)?
4. **Start with forwarding (option D)** while you find out the host details? Recommended.
5. **Technicians:** should they see email threads linked to their own jobs, or no email at all?
6. **Replying from the app:** needed in the first version, or is read + link + notes enough to start?
7. **Retention:** keep everything forever (archive only), or archive after N years? Attachments size limit?
8. **Backfill:** how far back should we import existing mail when a mailbox is connected (30 days, 1 year, all)?
9. **Auto-link to clients by domain:** OK to treat any address at a client's domain (e.g. `@yalelo…`) as that
   client, configurable per client?
