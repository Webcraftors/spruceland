# 15 — Security hardening

Plan (findings and decisions), approved by Mwando 2026-12-31: https://claude.ai/artifact/3cepBuQxtNVwAVD6wBMwLc
Rules this follows: [security-standard.md](../security/security-standard.md). Finding 3 (assistant) is in PR 2.

## Installed (code), not applied (database)
| Finding | What changed | Where |
|---|---|---|
| 1 Sign-off identity | People can't change their own name or Employee ID; a company admin or Spruceland does, with a reason and an audit entry. Spruceland sees which account approved a repair | 0022, Team → Name & Employee ID |
| 2 No limits | Per-person limits counted in the database, changed by a Super Admin in Settings → Use limits; server routes refuse with 429 | 0022, `http.server.ts` |
| 4 Leavers | Job cards and email drafts need an active account and current access | Already so in the live functions |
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
  real migrations over a stand-in core schema, with the live bodies of the functions that are stricter than 0003–0009. Before 0022, signing as someone else, reading after leaving, and 200
  tickets in a row all succeeded; now all are refused. Finance runs 0012–0020 still pass.
- Unit suite (mocked network), type check, build.
- Production build in Chromium, signed out, 8 pages: pages load and become interactive, no page error, an injected
  script is blocked.

## Pending
- **Owner's go-ahead, then in this order:** back up (Lovable → Cloud → export database), `0010`, `0011`, `0013`, `0014`,
  `0015`, `0016`, `0017`, `0019`, `0020`, `0021`, `0022`, `0023`, `0024`, regenerate types, publish, repeat the attacks
  per role. `0018` comes with PR 1. Skip `0012` (withdrawn).
  - Until 0022 is applied the server counts nothing (logged) and every finance address asks for confirmation.
- **Second sign-in code** for Super Admin and Owner (finding 11): with the running database.
- **Real devices:** both Android apps, push, and the Lovable editor and badge under the new script policy.
- Limit on failed sign-ins and invitation-token guesses: Supabase sign-in settings, checked on resume.

## Read from the live database, 2026-12-31 and 2027-01-02 (reading only)
- Every table has row-level security, signed-out visitors can run no function, every privileged function fixes its search
  path. The core permission functions were read and are sound. Their owner bypasses row-level security, so forcing it is safe.
- Comparing the waiting migrations with the live functions found these, now corrected:
  - `0012` would have replaced a stricter live `set_role_permissions`. Withdrawn.
  - `0022` was written on the 0003–0009 bodies of six functions that had since been tightened by hand in the live
    database. Four are rebuilt on the live bodies, two needed no change.
  - `0022` passed the arguments of `is_protected_membership` in the wrong order, compared a text id with a uuid, and its
    image rule would have refused photos kept in the project's own storage.
  - `0023` would have narrowed the live equipment-documents bucket. It now only adds the file types the app offers.
- **Lesson:** most shipped functions differ from their migration file. Before revising one, read its live body.
