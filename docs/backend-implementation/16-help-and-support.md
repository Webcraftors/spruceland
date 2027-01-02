# 16. Support questions, guide feedback and contact details (Help Centre, Part 2)

Built 2026-12-31. Migration `0024_help_and_support.sql` is committed and **not applied**. No AI. Part 1 is in
[15-help-centre.md](15-help-centre.md).

## Owner's decisions (2026-12-31)
- Owner, Admin and Super Admin answer. This is the new permission `support.answer`, so another role can be given it.
- A person can have 5 open questions and ask 10 a day. They can add 20 messages an hour.
- Deleting an account wipes that person's question text, name and email. The emptied rows stay.

## Installed
- **Asking:** `/help/ask` for staff and `/client/app/help/ask` for clients, with the asker's own questions and answers.
- **Answering:** `/admin/support`, with the number waiting in the menu, internal notes and search.
- **Contact details:** one row, edited under Support by holders of `support.contact.manage` (Owner, Admin, Super Admin).
  Only what is filled in is shown. The address the owner confirmed on 2026-12-31 is filled in to begin with, and is also in
  `src/lib/support/contact.ts` for signed-out visitors and for everybody until 0024 is applied.
- **Guide feedback:** "Was this guide useful?" under each guide. Support sees totals and comments, never names.
- **Alerts:** the bell for staff, a number on Help and a short message for everybody, and phone push. Alerts carry the
  reference only, never the text.
- Until 0024 is applied, the ask page says asking isn't switched on, and the feedback and Support menu stay hidden.

## Threats and the test for each
Tests are in `scripts/sql-test/support/attacks.sql`.

| Threat | What stops it | Test |
| --- | --- | --- |
| A colleague or company admin reads a question | Only the asker and support match; nothing goes in the audit log they can read | own manager reads, writes, closes; nothing in the audit log |
| Guessing ids | "Not yours" and "doesn't exist" give one answer | same answer as for a made-up id |
| Pretending to be someone, or another company | Name, email and role come from our records; the company must be the asker's own | ask as another company; owner reads who asked |
| Seeing internal notes | Notes are filtered in the database, even for support staff on their own question | note hidden; no notes on your own question |
| Going around the functions | No table grants, forced row security, helpers not callable | read tables; helpers; signed out; server key |
| Flooding | Open limit under a lock, plus `usage_require` | sixth open; eleventh in a day; 21st message |
| Rewriting history | Messages are append-only | edit or delete a message |
| Leaking through alerts | Reference only | alerts never carry the text |
| A suspended person | `is_active_user` everywhere | suspended asker, suspended admin |
| Data left after deletion | A trigger erases before a profile is deleted | erased everywhere |

## Tested (not live)
- The attack tests pass on local PostgreSQL 16, together with the security branch's real migration 0022 and its
  stand-in core schema (stub-tested). Five deliberate weakenings of the migration each made them fail.
- Type check, build, unit suite, and a mocked-network browser run (`scripts/e2e/mocked-help.cjs`, 20/20 steps). The
  mocked desk is made-up data, so that run proves the screens, not the rules.

## Before switching on
1. The security pull request is merged (done 2026-12-31). 0024 needs its migration 0022.
2. Apply 0022 and then 0024, on the owner's go-ahead. 0024 stops itself if the role applying it can't bypass row security.
3. Delete 0024's line in `src/lib/help/pending.ts` and regenerate the database types.
4. Repeat the attacks with real accounts, and send one question from each portal.

## Pending
- The app has no account deletion. The erase step is ready for when it does.
- Files can't be attached to a question. Not asked for.
