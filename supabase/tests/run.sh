#!/usr/bin/env bash
# Applies the migrations to a scratch Postgres database and runs the RLS tests.
# Usage: PGHOST=... PGPORT=... PGUSER=... supabase/tests/run.sh
set -euo pipefail
cd "$(dirname "$0")/.."
db=lkems_test
dropdb --if-exists "$db" && createdb "$db"
psql -q -v ON_ERROR_STOP=1 -d "$db" -f tests/supabase_stub.sql 2>&1 | grep -v -i "wal_level" || true
for f in migrations/*.sql; do psql -q -v ON_ERROR_STOP=1 -d "$db" -f "$f"; done
psql -q -v ON_ERROR_STOP=1 -d "$db" -f tests/rls_test.sql 2>&1 | grep -oE '(ok: .*|ERROR.*|FAIL.*|All RLS.*)'
