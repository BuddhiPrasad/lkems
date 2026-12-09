#!/usr/bin/env bash
# Runs the test-data seed and remove scripts against a scratch database.
# Usage: PGHOST=... PGPORT=... PGUSER=... supabase/tests/seed_test.sh
set -euo pipefail
cd "$(dirname "$0")/.."
db=lkems_seed_test
dropdb --if-exists "$db" && createdb "$db"
run() { psql -q -v ON_ERROR_STOP=1 -d "$db" "$@"; }
run -f tests/supabase_stub.sql 2>&1 | grep -v -i "wal_level" || true
for f in migrations/*.sql; do run -f "$f"; done
run -f tests/seed_stub.sql
seed() { sed 's/__TEST_PASSWORD__/LocalTestPass1/' seed/test_data.sql | run; }
seed
run -At -c "select 'users', count(*) from auth.users union all select 'students', count(*) from public.students
  union all select 'tournaments', count(*) from public.tournaments union all select 'matches', count(*) from public.matches
  union all select 'completed matches', count(*) from public.matches where status = 'completed'
  union all select 'kata performances', count(*) from public.kata_performances"
run -f seed/remove_test_data.sql
left=$(run -At -c "select (select count(*) from auth.users) + (select count(*) from public.profiles) + (select count(*) from public.students)
  + (select count(*) from public.tournaments) + (select count(*) from public.payments) + (select count(*) from public.associations)
  + (select count(*) from public.referees) + (select count(*) from public.subscription_plans) + (select count(*) from public.tournament_requests)")
[ "$left" = "0" ] || { echo "FAIL: $left rows left after removal"; exit 1; }
seed
echo "Seed, remove and re-seed passed"
