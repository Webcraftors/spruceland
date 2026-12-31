# 15 — Security hardening

Plan (findings and decisions), approved by Mwando 2026-12-31: https://claude.ai/artifact/3cepBuQxtNVwAVD6wBMwLc
Rules this follows: [security-standard.md](../security/security-standard.md). Finding 3 (assistant) is in PR 2.

## Installed (code), not applied (database)
| Finding | What changed | Where |
|---|---|---|
| 1 Sign-off identity | People can't change their own name or Employee ID; a company admin or Spruceland does, with a reason and an audit entry. Spruceland sees which account approved a repair | 0022, Team → Name & Employee ID |
| 2 No limits | Per-person limits counted in the database, changed by a Super Admin in Settings → Use limits; server routes refuse with 429 | 0022, `http.server.ts` |
| 4 Leavers | Job cards and email drafts need an active account and current access | 0022 |
| 5 Headers | Script policy with a per-request nonce, HSTS, nosniff, referrer and permissions policies. Only the Lovable editor may frame the app | `security-headers.ts` |
| 6 Finance email | 5 addresses, 50 a day, new addresses confirmed, retry can't send twice | `finance-send.server.ts`, 0022 |
| 7, 8 Errors, body size | Database wording stays in the server log; bodies stop at their limit | `http.server.ts` |
| 9 Internal reasons | Clients no longer receive return/reopen reasons or the escalation note | 0022 |
| 10 Knowledge files | A file belongs to its own article; technicians open files of published articles only | 0022, 0023 |
| 12 Packages | Updated. One moderate advisory left (esbuild through drizzle-kit, developer tool only) | `bun.lock` |
| 13, 14 Storage | Rules, types and sizes for all five private buckets | 0023 |
| 15 Checks | Tests, types, build, package scan and attack tests on every push, scan weekly | `.github/workflows/checks.yml` |
| 16 Leftovers | Unused invitation function removed; stored image addresses must be https | 0022 |

## Tested
- **Stub-tested:** `scripts/sql-test/security/run.sh` repeats the attacks as the attacker on a local Postgres with the
  real migrations over a stand-in core schema. Before 0022, signing as someone else, reading after leaving, and 200
  tickets in a row all succeeded; now all are refused. Finance runs 0012–0020 still pass.
- Unit suite (mocked network), type check, build.
- Production build in Chromium, signed out, 8 pages: pages load and become interactive, no page error, an injected
  script is blocked.

## Pending
- **Database resume:** apply 0022 and 0023 on Mwando's go-ahead, regenerate types, repeat the attacks per role.
  - `can_manage_members` and `is_protected_membership` are live functions whose code isn't here. Confirm the second takes
    `organization_members.id`; if it doesn't, the owner-protection check in `set_member_identity` would not work.
  - Review the live core permission functions. Check the function owner can bypass row-level security before forcing it.
  - 0023 may have to be entered in the dashboard if hosted storage refuses it.
  - Until 0022 is applied the server counts nothing (logged) and every finance address asks for confirmation.
- **Second sign-in code** for Super Admin and Owner (finding 11): with the running database.
- **Real devices:** both Android apps, push, and the Lovable editor and badge under the new script policy.
- Limit on failed sign-ins and invitation-token guesses: Supabase sign-in settings, checked on resume.
