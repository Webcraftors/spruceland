# Centralized email threads ("STGL Mail") — plan

Status: **approved 2026-12-17; M1 built** (record `backend-implementation/13-mail.md`, migration 0018 not applied).
Written 2026-12-17 for Mwando; updated the same day with his answers (section 0). WhatsApp and SMS are later
phases and are only designed-for here, not planned in detail. Nothing in this plan changes the standing gates in
`CLAUDE.md` (no hard deletes, function-only tables, migrations committed but not applied until the database is
back, `breakdown_email_drafts` stays staff-owned and untouched).

## 0. Owner decisions (Mwando, 2026-12-17)
| # | Question | Decision |
|---|---|---|
| 1 | Mail host | Unknown for now; Mwando will supply it later. |
| 2 | Which mailboxes | **All of them:** shared mailboxes and every staff member's own mailbox. |
| 3 | Private mail | Yes. Any staff member can mark a message/thread **private**; then only that mailbox's owner and the **Owner** role see it. Everything else is visible to staff with mail access (public by default). |
| 4 | Start with forwarding | Yes, forwarding (option D) is the starting point. |
| 5 | Technicians | Yes, they see threads linked to their own jobs/tickets. |
| 6 | Reply/send from the app | **No.** The app never sends mail for this feature. Instead each thread has an **"Open in mail"** button that opens the reply in the company's own mail (mailto: link, or a configurable webmail URL such as Gmail/Outlook/cPanel webmail). Sending from the app may come much later. |
| 7 | Retention / backfill | Keep everything indefinitely (archive only, never delete) and import as far back as possible. |
| 8 | Auto-link by client domain | **Yes.** Addresses at a client's own domain link to that client (set per client; public domains like gmail.com never count). Admins can also link by hand and **verify** automatic links. |
| 9 | "Open in mail" target | The **device's own mail app** (`mailto:`). |
| 10 | Old mail | No exports for now; forwarding as is, and old mail comes in once the direct host connection is built. |
| 11 | AI | Wanted: AI to tidy, arrange and summarise mail. Options in section 4A; Mwando to pick. |

Consequence of 7 + 4: forwarding only captures mail from the day the forward rule is switched on. Old mail needs
either the direct connection for STGL's host (option A/B/C, read-only, which can walk the whole mailbox) or a
one-off **import of exported mailboxes** (`.mbox` from Google Takeout/Thunderbird, `.pst` from Outlook, or `.eml`
files) through the same ingestion path. The import tool is added to M2 below. Duplicates are ignored by Message-ID,
so importing and forwarding can overlap safely.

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
- **AI help:** see section 4A.

## 4. What people see
- **Mail** section in the staff console: shared inbox list (filters: mailbox, client, linked/unlinked, assigned
  to, status open/waiting/done, has attachment), thread view with full headers on demand, attachments, internal
  notes, links panel, assignee and status.
- **"Emails" tab** on Client 360, ticket, job card, quote and invoice pages, showing linked threads.
- **Technician app:** read-only list of threads linked to their own jobs, if permitted (Q5).
- **Client portal:** nothing in the first version. Clients never see internal mail or notes.
- **No sending from the app** (owner decision). Each thread has **"Open in mail"**: a `mailto:` reply link
  pre-filled with the recipients, `Re:` subject and our thread reference, or the company webmail URL configured
  in Settings → Email. The staff member sends from their normal mail; if their outgoing mail is forwarded/Bcc'd to
  the app, the sent copy threads back automatically.

## 4A. AI for mail (options for Mwando to pick)
Built on the Phase 4 assistant (`docs/backend-implementation/11-assistant.md`): same Anthropic key, same
Settings → AI assistant page, same monthly token limit, same rules.

**Rules that carry over**
- **It reads freely, changes nothing without a yes.** Anything that creates or changes a record (ticket, quote,
  payment match, link, merge) is a **suggestion card** with Confirm / "Don't do it", exactly like the assistant's
  proposal cards. Admins verifying links is the same card.
- The only things it may do on its own are **labels that change no business record** (category, priority,
  "newsletter/automatic"), and each of those can be switched off in Settings. Everything it did is visible and
  reversible, and logged.
- **Permission-scoped.** In the panel it only sees threads the person may see. Background processing stores
  results on the thread, so they inherit the thread's visibility.
- **Private mail:** by default the AI does **not** process private messages (configurable). Nothing is sent to the
  AI provider for them.
- Each feature has its own on/off switch and model choice (a smaller, cheaper model for sorting, the main model
  for summaries and questions), so cost stays under the monthly limit.

**What it can do**
| # | Feature | What people get |
|---|---|---|
| 1 | **Sort on arrival** | Each conversation gets a category (breakdown report, quote request, order/PO, payment/remittance, complaint, supplier, internal, newsletter/automatic, spam) and an urgency (e.g. "weighbridge down" = urgent). The inbox can be filtered by these. |
| 2 | **Clean-up** | Hides signatures, legal disclaimers and the long quoted history in the reading view (original kept untouched); flags auto-replies, newsletters and duplicates; suggests merging conversations that are really one topic, or splitting one that went off topic. |
| 3 | **Summaries** | A short summary at the top of every conversation, updated as messages arrive, plus "what's new since you last looked". |
| 4 | **Smart linking** | Suggests the client, site/store, equipment, ticket, job, quote or invoice from what the email says ("the scale at the Kafue store"), with how sure it is. Admins verify. Adds to the domain and reference-number rules. |
| 5 | **Turn email into work** | Spots requests and proposes the next step: a breakdown ticket from a fault report, a draft quote from a quote request, matching a remittance advice to an invoice payment, a follow-up reminder from "we'll get back to you Friday". All need a yes. |
| 6 | **Nothing slips** | Flags conversations waiting on STGL for too long (configurable days) and nudges the assignee; a daily digest per person ("3 urgent, 2 waiting on you") and an optional weekly summary for the Owner. |
| 7 | **Ask your email** | In the assistant panel: "What did Yalelo say about the Ndola weighbridge last month?" or "Which clients complained about calibration this quarter?" Answers cite the emails, within the person's permissions. |
| 8 | **Read attachments** | Pulls details out of PDFs and photos (purchase orders, remittances, calibration certificates, photos of a broken display) and offers to fill the matching fields. |
| 9 | **Reply drafts** | Writes a suggested reply the person copies into their own mail via "Open in mail". The app still sends nothing. |
| 10 | **Client communication view** | On Client 360: a running summary of recent conversations, open asks and tone (happy, frustrated), so anyone can pick up the relationship. |

**Recommended first set:** 1, 2, 3, 4 and 7 in M1/M2 (they make the inbox usable from day one); 5, 6, 8 next;
9 and 10 after that.

**Needs:** the `ANTHROPIC_API_KEY` (not set yet) and Mwando's choice. Email content goes to Anthropic's API for
processing; the Settings page states that, as the assistant panel already does.

## 5. Permissions (new, configurable per role like the finance ones)
| Permission | Default roles | Lets you |
|---|---|---|
| `mail.view` | Owner, Admin, Accountant, Manager | Read every non-private thread in every captured mailbox (shared and personal) |
| `mail.view.private` | Owner | Also read threads other staff marked private |
| `mail.view.linked` | Technician | Read only non-private threads linked to jobs/tickets they are assigned to |
| `mail.link` | Owner, Admin, Manager | Link/unlink, assign, change status, split/merge |
| `mail.note` | everyone who can view | Add internal notes and @mentions |
| `mail.private.mark` | everyone, on their own mailbox | Mark/unmark their own messages private (logged) |
| `mail.settings.manage` | Owner, Admin | Add/pause/archive mailboxes, rules, domains, retention |

A staff member always sees their own mailbox. Private messages are visible only to the owner of the mailbox and
`mail.view.private` (Owner role by default). Threads are public by default (owner decision). Finance-linked threads still respect `finance.documents.view`.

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
- **M1 also includes:** private flag, "Open in mail" (`mailto:`) link, technician view of linked threads,
  admin link verification, and the AI features Mwando picks from section 4A's first set.
- **M2 — History and direct connection:** import of exported mailboxes (`.mbox`/`.pst`/`.eml`) for old mail;
  once the host is known, the read-only Google, Microsoft or IMAP connector with full backfill ("as far back as
  possible"); @mentions with notifications, assign/status, split/merge.
- **M3 — Act on email:** "create breakdown ticket from this email", assistant summaries and link suggestions
  (confirm-before-write). Sending from the app stays out unless Mwando asks for it later.
- **Later — WhatsApp and SMS:** the same `threads / messages / links` shape gets a `channel` column so WhatsApp
  Business and SMS conversations show in the same timeline. Not designed in detail yet.

## 8. Things that need outside accounts or the database
- The live database (paused) for any real save, read or permission check.
- Access to STGL's mail admin console (Google Workspace super admin, Microsoft 365 global admin, or cPanel/IMAP
  passwords) to grant read access. Mwando/STGL do this; nothing is guessed.
- A DNS change for the forwarding subdomain (MX records for Resend Receiving).
- STGL sign-off under Zambia's Data Protection Act (2021) on capturing staff mailboxes (Q3, Q7).

## 9. Questions still open
1. **Where is STGL's email hosted?** (Mwando will find out.) Needed for the direct connection (old mail) and the
   forwarding setup steps; the domain name alone is enough to check its MX records.
2. **Which AI features** from section 4A (recommended first set: 1, 2, 3, 4, 7)?
3. **Go-ahead to build** M1.
