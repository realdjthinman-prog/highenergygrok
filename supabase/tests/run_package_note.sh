#!/usr/bin/env bash
# The guest's note on a package booking (deploy/package-note): builds the birthday packages schema (run_birthday_packages.sh, which leaves
# birthday_packages.sql applied), then check (before), the file twice, the migration mirror (cmp), check (after), package_note_test.sql,
# birthday_packages_test.sql again, the undo twice (the constraints and triggers of party_requests exactly as before), and the file again.
# Usage: PGHOST=/tmp PGPORT=54351 PGUSER=postgres supabase/tests/run_package_note.sh
# Never point this at a real Supabase project: the stub drops the public, auth and storage schemas.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
export DB=${DB:-hecg_package_note}
D=../deploy/package-note; M=../migrations
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
bash run_birthday_packages.sh >/dev/null
echo "   base: birthday packages on every migration"
cmp -s $D/package_note.sql $M/20270114000000_package_note.sql || { echo "FAIL: $M/20270114000000_package_note.sql differs from $D/package_note.sql"; exit 1; }
snap() { q -At -c "select md5(coalesce((select string_agg(conname || pg_get_constraintdef(oid), ',' order by conname) from pg_constraint where conrelid = 'public.party_requests'::regclass), '') || '|' ||
   coalesce((select string_agg(tgname, ',' order by tgname) from pg_trigger where tgrelid = 'public.party_requests'::regclass and not tgisinternal), '') || '|' ||
   coalesce((select string_agg(proname, ',' order by proname) from pg_proc where pronamespace = 'public'::regnamespace), ''))"; }
before=$(snap)
r=$(q -At -f $D/check_package_note.sql); [[ $r == CHECK\|* ]] || { echo "FAIL: check before should say CHECK ($r)"; exit 1; }
for run in 1 2; do out=$(q -At -f $D/package_note.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: package_note.sql (run $run)"; exit 1; }; done
r=$(q -At -f $D/check_package_note.sql); [ "$r" = "ok|t|t|t|0" ] || { echo "FAIL: check after ($r)"; exit 1; }
echo "   package_note.sql: ok (twice), check: $r"
t() { out=$(q -f $1.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL" | head -8; echo "FAIL: $1.sql"; exit 1; }; echo "$out" | grep -q "$2" || { echo "$out" | tail -5; echo "FAIL: $1 did not pass"; exit 1; }; }
t package_note_test "PACKAGE NOTE PASSED"; echo "   package_note_test: PASSED"
t birthday_packages_test "BIRTHDAY PACKAGES PASSED"; echo "   birthday_packages_test: still PASSED"
for run in 1 2; do out=$(q -At -f $D/package_note_undo.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: undo (run $run)"; exit 1; }; done
r=$(q -At -f $D/check_package_note.sql); [[ $r == CHECK\|* ]] || { echo "FAIL: undo left things behind ($r)"; exit 1; }
[ "$(snap)" = "$before" ] || { echo "FAIL: undo did not restore party_requests exactly"; exit 1; }
t birthday_packages_test "BIRTHDAY PACKAGES PASSED"
echo "   undo (twice): party_requests exactly as before ($r)"
q -At -f $D/package_note.sql >/dev/null
r=$(q -At -f $D/check_package_note.sql); [ "$r" = "ok|t|t|t|0" ] || { echo "FAIL: check after undo + redo ($r)"; exit 1; }
t package_note_test "PACKAGE NOTE PASSED"
echo "PACKAGE NOTE ALL OK ($r)"
