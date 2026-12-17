# 11 — AI assistant (Phase 4)

Status: **installed in code, migration committed but NOT applied** (database paused). Built 2026-12-17.

## What it does
- A side panel ("Ask the assistant") in every portal: STGL staff console, Super Admin and the client portal.
- Reads automatically, as the signed-in person: every tool calls an existing permission-checked database function
  with the person's own session, so it can only see what that person can already see.
- Reads the current page (visible text of the main area, up to 12,000 characters) and one attachment per message
  (PDF, image, or text/CSV up to 4.5 MB). The panel tells people that page text is sent to the AI provider.
- Never changes anything on its own. A change becomes a **proposal card** with Confirm / "Don't do it". Only a
  confirmed proposal runs, as the person, in the proposal's own organization, once, within 30 minutes.
- Client portal assistant is **read-only from day one** (owner decision 2026-12-17): it has no write tools, and
  the database refuses any proposal from a client conversation as a second guard.
- Explains how to use the app (staff and client guides in `src/lib/assistant/prompt.ts`). Built by AfriTech
  Systems Limited for Spruceland Technologies Group.

## Pieces
| Piece | File |
|---|---|
| Tables, functions, grants | `drizzle/migrations/0016_assistant.sql` |
| Tool registry (34 tools, read/write, per-portal) | `src/lib/assistant/tools.ts` |
| System prompt | `src/lib/assistant/prompt.ts` |
| History merge, page block, titles | `src/lib/assistant/history.ts` |
| Browser calls, attachment reader, display rebuild | `src/lib/assistant/client.ts` |
| Server route (`POST /api/public/assistant`, ops `turn` and `decide`) | `src/server/assistant.server.ts`, `src/routes/api/public/assistant.ts` |
| Panel | `src/components/assistant/AssistantPanel.tsx` (mounted in `AppShell.tsx` and `client_.app.tsx`) |
| Owner settings card | `src/components/assistant/AssistantSettings.tsx` (Settings page; hidden for people the database refuses) |

### Migration 0016
- Tables (RLS on, no table grants): `assistant_settings`, `assistant_conversations`, `assistant_messages`
  (append-only, enforced by trigger), `assistant_actions` (pending → confirmed/rejected → executed/failed, or expired).
- Exposed functions: `assistant_turn_context`, `assistant_start_conversation`, `assistant_list_conversations`,
  `assistant_get_conversation`, `assistant_append_messages`, `assistant_set_conversation_status` (archive, no delete),
  `assistant_propose_action`, `assistant_decide_action`, `assistant_finish_action`, `get_assistant_settings`,
  `save_assistant_settings` (reason required, audited).
- Internal helpers revoked from `authenticated`: `own_assistant_conversation`, `assistant_month_usage`,
  `effective_assistant_settings`. Client organizations follow the STGL organization's settings.
- Audit rows: `assistant.action_executed`, `assistant.action_failed`, `assistant.settings_saved`. Documents and
  payments the assistant creates carry `created_via = 'assistant'`.

### Configurable (Settings → AI assistant; Owner or Super Admin)
On/off, allow changes (always asks first), client assistant on/off, model (default `claude-opus-5-5`), effort
(low/medium/high, default medium), monthly token limit (default 5,000,000; 0 = no limit), extra instructions.

### Model call
Anthropic Messages API via `@anthropic-ai/sdk`: streaming with `finalMessage()`, adaptive thinking, effort from
settings, server-side refusal fallback (`fallbacks: "default"`), prompt caching, tool inputs validated with zod
before anything runs, at most 8 tool rounds per turn. Server-only secret **`ANTHROPIC_API_KEY`** — not set yet
(owner adds it). Without it the route answers 503 "isn't set up yet" and the panel shows that message.

## Evidence (2026-12-17)
- **Stub-tested** (local PostgreSQL 16 with the stand-in core schema, `scripts/sql-test/run.sh 0013 0014 0015 0016`):
  all passed — ownership, portal rules, client proposals refused, writes-off refused, decide once/owner only/expiry,
  append-only trigger, usage cap inputs, settings access and audit.
- Unit tests (mocked network): `src/lib/assistant/assistant.test.ts` (tool/portal rules, schemas, client pinning,
  history, display) and `src/server/assistant.server.test.ts` (read flow, write → proposal → runs only after
  confirm, reject never runs, client gets no write tools and a forged call is refused, missing key → 503).
  Full suite 111/111. Type check and build pass.
- **Not tested:** any real model call (no key yet), any live database call (paused), real RLS/permission behaviour.

## Pending
- Owner adds `ANTHROPIC_API_KEY` as a server secret; apply 0016 after 0013–0015 when the database resumes.
- Live acceptance: staff read, staff confirm-a-change, client read-only, Super Admin, usage cap.
- Phase 6 adds template-from-sample and the remaining finance helpers on top of this.
