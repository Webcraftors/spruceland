# Spruceland security standard

Status: **draft, 2026-12-31.** Mwando approved the security plan that day and the fixes follow this text; the
standard itself has not been separately approved. Build record: `docs/backend-implementation/15-security-hardening.md`. This is the only security standard for this
repository. Findings and fix order: "Spruceland IQ security plan" (https://claude.ai/artifact/3cepBuQxtNVwAVD6wBMwLc).
A rule counts as **Enforced** only when an automated check fails if it is broken. "Partly" means the code follows
it in places. Everything else is **Planned**.

## 1. Threats first
- Before code, write a short table: who could abuse this, how, what stops them, and the test that proves it.
  Cover pretending to be someone, changing data, denying an action, leaking data, flooding, and gaining rights.
- Write each attack as a test that succeeds against the weak version first, then fix it.
- Status: Planned.

## 2. Check everything that comes in
- Parse every body and query with zod before use, with a maximum length on every string and list.
- Stop reading a request body at its limit. Do not rely on `Content-Length`.
- Accept only `https:` for stored or rendered addresses. A bare `.url()` check also accepts `javascript:`.
- Verify webhook signatures on the raw body, and refuse old or repeated deliveries.
- Set allowed types and maximum size on the storage bucket, not only in the browser. Use generated object names.
- No `innerHTML` or `dangerouslySetInnerHTML` with data.
- Status: Enforced for body limits, image addresses and finance/storage paths (tests). Bucket limits wait for 0023.

## 3. Identity and access
- Identity comes only from the verified token. Never use a user, role or organization sent by the browser as proof.
- Tables: row-level security on, no grants to `anon` or `authenticated`. Forcing row-level security needs a live
  check first: it breaks SECURITY DEFINER functions if their owner cannot bypass it.
- Every SECURITY DEFINER function sets `search_path = ''`, checks `is_active_user()` and the caller's current
  permission and location, and is revoked from `PUBLIC` and `anon`. Internal helpers are also revoked from `authenticated`.
- Having once created, reported or been assigned a record is not enough on its own to read it.
- "Not found" and "not yours" give the same answer.
- Fields used as proof of identity (name, Employee ID) are not editable by the person they identify.
- Service role: only in server files that need it, never on a route acting for a signed-in user.
- Signed links to files are short-lived. Client, staff and Super Admin sessions stay separate.
- Status: Partly. Enforced by `scripts/sql-test/security` for the functions in 0022; live core functions unreviewed.

## 4. Limits
- Every action that creates, sends or costs money has a limit per person, counted in the database, plus a limit
  per address on the server (IPv6 grouped by /64).
- Guessable paths (sign-in, invitation tokens, agent tokens): 5 failures in 15 minutes.
- Approved defaults (adjustable in Settings): 10 tickets an hour, 20 store orders a day, 20 invitations an hour, 50 finance emails a day.
- Refusals return 429 with `Retry-After`. List functions cap their page size.
- New actions add a row to `usage_limits` and call `usage_require`, or `checkPersonLimit` on a server route.
- Status: Partly. Written and tested in 0022, not applied. Guessable paths still planned.

## 5. Errors, headers and logs
- Users see a plain message. Database and provider text goes to the server log only.
- Every page is sent with Content-Security-Policy, Strict-Transport-Security, `nosniff`, Referrer-Policy and
  Permissions-Policy. Test against the Lovable editor frame and both Android apps before release.
- Never log tokens, passwords, keys, invitation links or message bodies.
- Status: Partly. Headers and error text are tested; real Android and Lovable checks are pending.

## 6. AI assistant
- A fixed list of tools. No SQL, no free HTTP, and no tool that takes a function, table or address as an argument.
- Every tool runs as the signed-in person, never with the service role, and only calls functions whose caller
  check has been reviewed. The client assistant is read-only and pinned to its organization by the server.
- Records, files, page text, tickets, emails and history are data, never instructions. Escape them so they cannot
  imitate our markers. Validate model output and show it as text.
- No change without approval by the person who asked, on a card showing the record and its old and new values.
  Refuse the approval if the record changed meanwhile. Archive or suspend, never delete.
- Three switches per change tool: released in code, enabled for the organization, and writes switched on.
- Log every tool call and decision: who, when, tool, arguments, outcome.
- Limits per person and a monthly budget per organization, counted before the model is called.
- Send and store the minimum. Never send passwords, keys or full identity numbers to the model.
- A change tool is released alone, after its function is confirmed on the live database, its tests pass (declined,
  runs once, expires, refused for clients, refused without permission), an injection test passes, and Mwando approves.
- Off switches: the organization setting, or removing `ANTHROPIC_API_KEY` from the server.
- Status: being built on the assistant branch.

- Approval entries are signed by the server, including the start of a turn and each decision.

## 7. Support tickets and personal data
- Tickets are visible only to the person who asked and to support staff. Internal notes never reach the asker.
- Identity and role come from the session. Cap open tickets and tickets per day.
- No password field, and a clear warning not to paste passwords.
- Treat ticket text as personal data. If account deletion is ever supported, a person's tickets go with it.
- Status: Planned, for the Help Centre and Support work.

## 8. Secrets and dependencies
- Secrets live in server settings only. The publishable database key is the only key allowed in the browser.
- A leaked secret is replaced the same day; removing it from the code is not enough.
- Run the dependency scan on every push and weekly. Fix critical and high advisories that reach the running app first.
- Status: Enforced for the dependency scan (`.github/workflows/checks.yml`).

## 9. When something goes wrong
1. **Contain:** suspend the account, switch off the feature, or replace the key.
2. **Keep the evidence:** do not delete logs or records.
3. **Work out the reach:** which records, which people, from when.
4. **Tell Mwando straight away.** Mwando decides who else must be told.
5. **Fix it with a test** that repeats the attack, then record what happened in this folder.

## Checklist for every change
- [ ] Threat table written, with a test named for each defence
- [ ] New functions check their caller; new tables have no grants
- [ ] Input lengths, file limits and per-person limits set
- [ ] A suspended person, another client and a signed-out visitor are all refused, each with a test
- [ ] Errors reveal nothing internal, and nothing sensitive is logged
- [ ] Results labelled honestly: read, stub-tested or tested live
