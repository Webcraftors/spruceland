#!/usr/bin/env bash
# Exercise new migrations on a throwaway local Postgres while the hosted database is paused.
#   PGHOST=/tmp/pg PGPORT=54329 PGUSER=postgres scripts/sql-test/run.sh 0013 0014 ...
# Creates database `sqltest`, applies the Supabase stub, the core stub, fixtures, the named
# migrations, then every tests/*.sql whose name starts with one of the given numbers.
# Write a number as +0016 to apply it without its tests (when a later migration replaces its behaviour).
# Tests use `\set ON_ERROR_STOP 1` and RAISE on failure, so any failure stops the run non-zero.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; repo="$(cd "$here/../.." && pwd)"
P=(psql -v ON_ERROR_STOP=1 -q -X)
"${P[@]}" -d postgres -c "DROP DATABASE IF EXISTS sqltest" -c "CREATE DATABASE sqltest"
for f in 00-supabase-stub.sql 01-core-stub.sql 02-fixtures.sql; do "${P[@]}" -d sqltest -f "$here/$f" >/dev/null; done
for n in "$@"; do n="${n#+}"; for f in "$repo"/drizzle/migrations/${n}_*.sql; do echo "apply $(basename "$f")"; "${P[@]}" -d sqltest -f "$f" >/dev/null; done; done
"${P[@]}" -d sqltest -c "INSERT INTO public.member_roles(member_id, organization_id, role_id) SELECT m.id, f.org, r.id FROM public._fixture_roles f JOIN public.organization_members m ON m.user_id=f.user_id AND m.organization_id=f.org JOIN public.roles r ON r.organization_id=f.org AND r.name=f.role ON CONFLICT DO NOTHING"
for n in "$@"; do [ "${n#+}" = "$n" ] || continue; for t in "$here"/tests/${n}*.sql; do [ -e "$t" ] || continue; echo "test $(basename "$t")"; "${P[@]}" -d sqltest -f "$t" ${SQLTEST_VERBOSE:+-o /dev/stderr} >/dev/null; done; done
echo "sql-test: all passed"
