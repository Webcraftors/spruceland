#!/usr/bin/env bash
# Attacks the support desk (0024) on a throwaway local Postgres. Needs 0022 and security/00-core.sql,
# which arrive with the security pull request.
#   PGHOST=/tmp/pg PGPORT=54329 PGUSER=postgres scripts/sql-test/support/run.sh
# Every check raises on failure. A pass is "stub-tested", never "tested live".
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; repo="$(cd "$here/../../.." && pwd)"
[ -e "$repo/scripts/sql-test/security/00-core.sql" ] || { echo "Merge the security pull request first: this needs its migration 0022 and test core."; exit 2; }
export PGOPTIONS="-c client_min_messages=warning"
P=(psql -v ON_ERROR_STOP=1 -q -X)
"${P[@]}" -d postgres -c "DROP DATABASE IF EXISTS supporttest" -c "CREATE DATABASE supporttest"
"${P[@]}" -d supporttest -f "$repo/scripts/sql-test/security/00-core.sql" >/dev/null
for n in 0000 0003 0004 0005 0007 0009; do "${P[@]}" -d supporttest -f "$repo"/drizzle/migrations/${n}_*.sql >/dev/null; done
"${P[@]}" -d supporttest -f "$repo/scripts/sql-test/security/01-live-revisions.sql" >/dev/null
sed '/^INSERT INTO public.company_branding/d' "$repo"/scripts/sql-test/02-fixtures.sql | "${P[@]}" -d supporttest >/dev/null
for n in 0011 0013 0014 0022 0024; do "${P[@]}" -d supporttest -f "$repo"/drizzle/migrations/${n}_*.sql >/dev/null; done
"${P[@]}" -d supporttest -f "$here/attacks.sql"
echo "support sql-test: all passed"
