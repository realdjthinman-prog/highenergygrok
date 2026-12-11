#!/usr/bin/env bash
# Database hardening (20261231220000) on the LIVE-like schema: builds the sim (run_admin_posting_targets.sh runs every migration up to
# 20261231200000), gives it prod's default grants, then: the check fails before; the migration twice; the check passes; function results
# before == after; behaviour as anon / authenticated; the undo (twice) restores grants, search_path, policies and the duplicate index; the
# migration again.
# Usage: PGHOST=/tmp PGPORT=54361 PGUSER=postgres supabase/tests/run_db_hardening.sh
# Never point this at a real Supabase project: the stub drops the public, auth and storage schemas.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
export DB=${DB:-hecg_db_hardening}
bash run_admin_posting_targets.sh >/dev/null
M=../migrations/20261231220000_db_hardening.sql; D=../deploy/db-hardening
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
q -f db_hardening_prep.sql
q -At -v tag=before -f db_hardening_snapshot.sql | sed 's/^/   snapshot /'
r=$(q -At -f $D/check_db_hardening.sql | cut -d'|' -f2 | tr -d '\n'); [ "$r" != "ttttttt" ] || { echo "FAIL: check passes before the migration ($r)"; exit 1; }
echo "   check before the migration: $r (expected: not all t)"
for i in 1 2; do out=$(q -f $M 2>&1) || { echo "$out" | tail -5; echo "FAIL: migration (run $i)"; exit 1; }; done
echo "   db_hardening: ok (twice)"
r=$(q -At -f $D/check_db_hardening.sql | cut -d'|' -f2 | tr -d '\n'); [ "$r" = "ttttttt" ] || { echo "FAIL: check ($r)"; exit 1; }
echo "   check_db_hardening: $r"
q -At -v tag=after -f db_hardening_snapshot.sql | sed 's/^/   snapshot /'
out=$(PGOPTIONS="-c client_min_messages=notice" q -f db_hardening_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|FAIL|CONTEXT|DETAIL" | head -12; echo "FAIL: db_hardening_test.sql"; exit 1; }
echo "$out" | grep -q "DB HARDENING PASSED" || { echo "$out" | tail -8; echo "FAIL: did not pass"; exit 1; }
echo "$out" | grep -E "NOTICE|NOTE" | sed 's/^/   /' || true
for i in 1 2; do q -f $D/db_hardening_undo.sql; done
r=$(q -At -c "select concat_ws('|',
  (select count(*) from hh_test.grants_before g join pg_proc p on p.oid = to_regprocedure(g.sig) where (select string_agg(a::text, ',' order by a::text) from unnest(p.proacl) a) is distinct from (select string_agg(a, ',' order by a) from unnest(g.acl::text[]) a) or p.proconfig::text is distinct from g.cfg),
  (select count(*) from hh_test.pol_before b join pg_policies a on a.tablename = b.tablename and a.policyname = b.policyname
     where regexp_replace(coalesce(a.qual, ''), '\( SELECT (auth\.uid\(\)|he_is_admin\(\)) AS \w+\)', '\1', 'g') is distinct from b.qual
        or coalesce(a.qual, '') ~ '\( SELECT auth\.uid'),
  to_regclass('public.idx_events_date') is not null, to_regclass('public.event_venue_venue_id_idx') is null)")
[ "$r" = "0|0|t|t" ] || { echo "FAIL: undo did not restore ($r)"; exit 1; }
echo "   undo: grants + search_path + policies + duplicate index back as before ($r)"
q -f $M
r=$(q -At -f $D/check_db_hardening.sql | cut -d'|' -f2 | tr -d '\n'); [ "$r" = "ttttttt" ] || { echo "FAIL: check after undo + redo ($r)"; exit 1; }
echo "DB HARDENING ALL OK"
