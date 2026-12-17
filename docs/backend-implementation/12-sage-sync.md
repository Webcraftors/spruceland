# 12 — Sage sync (Phase 5)

Status: **installed in code, migration committed but NOT applied** (database paused). Built 2026-12-17.
Owner decision 2026-12-17: support both Sage Business Cloud Accounting and Sage 50 / Pastel.
Setup, field mapping and the agent protocol: [../integrations/sage-sync.md](../integrations/sage-sync.md).

## Pieces
| Piece | File |
|---|---|
| Tables, functions, grants | `drizzle/migrations/0017_integrations.sql` |
| Business Cloud mapping (pure, unit-tested) | `src/lib/integrations/sage-za.ts` |
| Business Cloud sync route `POST /api/public/sage` (test, push, pull, customers) | `src/server/sage.server.ts`, `src/routes/api/public/sage.ts` |
| Sage 50 / Pastel agent route `POST /api/public/sage-agent` | `src/server/sage-agent.server.ts`, `src/routes/api/public/sage-agent.ts` |
| Browser wrappers | `src/lib/live/integrations.ts` |
| Screen (Financials → Sage) | `src/components/finance/SageIntegration.tsx` |

### Migration 0017
- Tables (RLS on, no table grants): `integration_connections` (one live connection per product per organization;
  agent token kept only as SHA-256 hash), `integration_external_ids` (our id ⇄ Sage id; re-linking keeps the old row
  as `replaced`), `integration_sync_log` (append-only, trigger-enforced).
- Signed-in functions: `list_integration_connections`, `save_integration_connection`, `set_integration_connection_status`
  (archive, never delete), `issue_integration_agent_token`, `integration_pending`, `integration_record_result`,
  `integration_record_pulled_receipt`, `integration_map_external_id`, `integration_log_test`, `list_integration_sync_log`,
  `list_integration_customer_links`, `integration_export_rows`.
- Service-role only (agent): `agent_integration_pending`, `agent_integration_record_result`, `agent_integration_pulled_receipt`.
- Internal (revoked from `authenticated`): `can_run_integration`, `integration_connection_row`, `integration_connection_json`,
  `integration_external_id`, `integration_sync_on`, `integration_pending_impl`, `integration_record_result_impl`,
  `integration_pulled_receipt_impl`, `agent_integration_connection`.
- Audits: `integration.connection_saved`, `integration.connection_active/paused/archived`, `integration.agent_token_issued`,
  `integration.record_linked`, and `finance.payment_recorded` (via `sage`) for pulled receipts.

## Evidence (2026-12-17)
- **Stub-tested** (local PostgreSQL 16, stand-in core schema, `scripts/sql-test/run.sh 0013 0014 0015 0016 0017`): all passed —
  permissions (technician/client refused, Admin runs but cannot configure), validation, queue order (documents wait for
  the client link), failure shown on the waiting record, duplicate-link refusal, pulled receipt created once and left
  unallocated, unknown Sage customer logged not created, Sage receipts never pushed back, re-link keeps history, CSV rows,
  agent token hash-only / refused when paused / retired on archive, append-only log, helpers not callable.
- Unit tests (mocked network): `src/lib/integrations/sage-za.test.ts` (request bodies, refusal before calling Sage when
  settings are missing, error/list/receipt parsing, URL and Basic sign-in) and `src/server/sage.server.test.ts` (push order
  and recording, Sage error message recorded, pull newest-first with stop, no secrets → 503 with no Sage call, paused/Pastel
  refused, test sign-in, agent token format and 403).
- **Not tested:** any real Sage call (no Sage credentials or company yet) and anything live (database paused).

## Pending
- STGL: Sage API key + a dedicated Sage user (Business Cloud), or a Pastel PC for the agent; company id, tax type ids,
  sales account and bank account ids.
- Confirm against STGL's company: `LineType` values, payment method ids, list paging/ordering parameters; Sage ID (OAuth)
  sign-in if their subscription requires it.
- Build the Windows sync agent for Sage 50 / Pastel (needs the Pastel SDK and licence).
- **Automatic sync (added 2026-12-17, migration `0019_integration_schedule.sql`, not applied):** per connection, Off / every hour / every 6 hours / once a day (Sage settings → Automatic sync). `POST /api/public/cron/sage-sync` (cron secret) runs due connections with the same rules as the manual buttons, up to 200 records each, then pulls receipts if that is on; logs with via `schedule`; records the last run on the connection. A schedule calling that route (hourly is enough) still has to be added in Lovable Cloud's cron settings once the database is back. Manual buttons are unchanged. Stub-tested (0019 tests) and unit-tested (`src/server/sage-cron.server.test.ts`).
