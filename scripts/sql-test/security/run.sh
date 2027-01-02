#!/usr/bin/env bash
# Repeats the security review's attacks on a throwaway local Postgres, against the real numbered
# migrations on top of a stand-in core schema (the live core functions are not in the repository).
#   PGHOST=/tmp/pg PGPORT=54329 PGUSER=postgres scripts/sql-test/security/run.sh
# Every check raises on failure. A pass is "stub-tested", never "tested live".
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; repo="$(cd "$here/../../.." && pwd)"
export PGOPTIONS="-c client_min_messages=warning"
P=(psql -v ON_ERROR_STOP=1 -q -X)
"${P[@]}" -d postgres -c "DROP DATABASE IF EXISTS sectest" -c "CREATE DATABASE sectest"
"${P[@]}" -d sectest -f "$here/00-core.sql" >/dev/null
for n in 0000 0003 0004 0005 0007 0009; do "${P[@]}" -d sectest -f "$repo"/drizzle/migrations/${n}_*.sql >/dev/null; done
"${P[@]}" -d sectest -f "$here/01-live-revisions.sql" >/dev/null
sed '/^INSERT INTO public.company_branding/d' "$repo"/scripts/sql-test/02-fixtures.sql | "${P[@]}" -d sectest >/dev/null
for n in 0011 0013 0014 0022 0023; do "${P[@]}" -d sectest -f "$repo"/drizzle/migrations/${n}_*.sql >/dev/null; done
"${P[@]}" -d sectest -f "$here/attacks.sql"
echo "security sql-test: all passed"
