# Sage sync: setup and agent protocol

Built 2026-12-17 (Phase 5). Migration `0017_integrations.sql` is committed, **not applied**. Nothing here has run
against a real Sage company yet.

## What syncs
| Record | Direction | Notes |
|---|---|---|
| Clients | app → Sage | Sent the first time they have an issued invoice/credit note or a receipt. Existing Sage customers can be linked by hand (Client links). |
| Issued invoices | app → Sage | Sent with **our** number (`useSystemDocumentNumber=false`), exclusive prices, tax mapped per tax code. |
| Credit notes | app → Sage | Sent as customer returns, referencing the original invoice number. |
| Receipts recorded here | app → Sage | Sent as customer receipts into the configured Sage bank account. |
| Receipts captured in Sage | Sage → app | Become payments here (`created_via = 'sage'`), **unallocated**, once each. Clients not linked yet are logged, not created. |
| Price items | Sage 50 / Pastel agent only, off by default | Business Cloud: link items by hand instead. |
| Suppliers | app → Sage (Business Cloud) | Sent by "Send suppliers to Sage" and the automatic run. Existing Sage suppliers can be linked by hand. |
| Supplier payments | app → Sage, **off by default** | Switch on under Sage → Suppliers & bills only if they are not also entered in Sage. |
| Sage suppliers and supplier invoices | Sage → app (read and compare) | Stored as a copy, compared with suppliers/bills here; "Add here" / "Record here" only on a person's click. Supplier invoice field names not yet confirmed against Sage. |

Rules: the app is master for documents it issued; Sage is master for receipts entered in Sage. Only records dated on
or after the connection's "Sync records from" date move. Nothing is deleted in either system. Cancelling a document
here after it was sent does **not** reverse it in Sage (do that in Sage); the log keeps the history.
Every attempt is one row in the append-only sync log; failures show next to the waiting record.

## Who can do what
- `finance.settings.manage` (Owner, Admin, Accountant): add/edit/switch on/pause/archive connections, link clients,
  issue agent tokens.
- `finance.documents.issue`: run a sync, read the waiting list and the log.
- `finance.payments.record`: needed to bring receipts in from Sage.
- `finance.documents.view`: CSV export.

## Sage Business Cloud Accounting (online)
Uses Sage's South Africa-region API (`https://accounting.sageone.co.za/api/2.0.0/…`), which serves Sage Accounting
companies in southern Africa. Each call carries `apikey` and `companyid` on the URL and signs in with HTTP Basic as a
Sage user (Sage's API overview; 5,000 calls per day per user; lists return at most 100 rows).

Server secrets (Lovable Cloud / Supabase secrets, never in the database or the browser):
- `SAGE_ZA_API_KEY` from Sage's developer programme (accounting.sageone.co.za → developer program)
- `SAGE_ZA_USERNAME`, `SAGE_ZA_PASSWORD`: a dedicated Sage user with only the access sync needs. 20 failed sign-ins
  in an hour lock a Sage user for 24 hours, so test once with "Test sign-in" before syncing.

Connection settings (Financials → Sage → Settings): company id, sign-in site, start date, Sage company currency
(documents in another currency are refused with a clear message), tax code → Sage tax type id map
(`VAT=1, ZERO=2, default=1`), line type (account or item) and the default sales account/item id, the bank account id
for receipts, optional payment method id.

**Needs confirming against STGL's Sage company** (a wrong value makes Sage reject the call; nothing bad is written):
the `LineType` values (assumed 0 = item, 1 = account; configurable), payment method ids, and the list parameters
used when pulling (`$orderby=Date desc`, `$skip`). Sage also offers Sage ID (OAuth 2) sign-in for this API; the
Basic sign-in is built first because it needs no app registration. If STGL's Sage subscription requires Sage ID,
that is a follow-up.

### Automatic sync
Sage settings → Automatic sync: Off (default), every hour, every 6 hours or once a day. The server's scheduled route
`POST /api/public/cron/sage-sync` (protected by the cron secret) sends waiting records and, when "Bring in receipts" is
on, pulls receipts — exactly like pressing the buttons, which keep working. Each run is in the sync log as
"automatic"; the connection card shows the last run. To turn the schedule on, add an hourly cron job for that route in
Lovable Cloud once migration 0019 is applied. Sage 50 / Pastel syncs on the agent's own timetable instead.

## Sage 50 / Pastel (desktop)
Pastel has no web API; Sage integrates it through its SDK on the Windows PC where the company data lives. So a small
**sync agent** runs on that PC, talks to Pastel through the SDK, and talks to us over HTTPS. **The agent program
itself is not built yet** — it needs the Pastel SDK, a Pastel licence and STGL's PC. The server side it calls is
built and tested:

1. In Financials → Sage, connect "Sage 50 / Pastel", save settings, **Issue agent token** (shown once; stored as a
   hash; replacing it retires the old one; archiving the connection retires it too). Switch sync on.
2. The agent calls `POST https://<app>/api/public/sage-agent` with `Authorization: Bearer stgl_sage_<64 hex>` and a
   JSON body:
   - `{"op":"pending","limit":50}` → `{connection:{id,name,settings}, items:[{entity_type, local_id, payload, last_error}]}`
     in dependency order (customers, items, invoices, credit notes, payments). Payload fields are the same as the
     Business Cloud ones (see `integration_pending_impl` in 0017).
   - `{"op":"result","entityType":"invoice","localId":"<uuid>","ok":true,"externalId":"<Pastel id>","message":"…"}`
     after each record is written in Pastel (or `ok:false` with the reason).
   - `{"op":"receipt","externalId":"<Pastel receipt id>","customerExternalId":"<Pastel customer code>","date":"YYYY-MM-DD","amount":100.00,"currency":"ZMW","reference":"…"}`
     for receipts captured in Pastel. Answer: `created`, `duplicate`, `unmapped_customer` or `before_start_date`.
3. A token that is wrong, replaced, or whose connection is paused/archived gets HTTP 403.

## Any Sage product: CSV
Financials → Sage → Export for Sage: clients, invoices (one row per line), credit notes, receipts, for a date
range. Columns are generic; map them in Sage's import screen. The export reads `integration_export_rows` from 0017, so it
works once 0017 is applied.
