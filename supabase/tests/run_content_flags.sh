#!/usr/bin/env bash
# Content flags (20261222000000) on the LIVE-like schema: builds the social-import sim (run_social_flyer_import.sh, which runs
# every migration ahead of it), adds rsvp + rsvp_login (main), then this migration twice, the check, content_flags_test.sql,
# the undo (twice) and the migration again.
# Usage: PGHOST=/tmp PGPORT=54361 PGUSER=postgres supabase/tests/run_content_flags.sh
# Never point this at a real Supabase project: the stub drops the public, auth and storage schemas.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
export DB=${DB:-hecg_content_flags}
bash run_social_flyer_import.sh >/dev/null
M=../migrations; D=../deploy/content-flags
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
q -f $M/20261220000000_rsvp.sql -f $M/20261221000000_rsvp_login.sql >/dev/null
cmp -s $M/20261222000000_content_flags.sql $D/content_flags.sql || { echo "FAIL: deploy/content-flags/content_flags.sql differs from the migration"; exit 1; }
r=$(q -At -f $D/check_content_flags.sql 2>/dev/null || true); [ "$r" != "ok|t|t|t|t|t|t" ] || { echo "FAIL: check passes before the migration"; exit 1; }
for i in 1 2; do out=$(q -f $M/20261222000000_content_flags.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: migration (run $i)"; exit 1; }; done
echo "   content_flags: ok (twice)"
r=$(q -At -f $D/check_content_flags.sql); [ "$r" = "ok|t|t|t|t|t|t" ] || { echo "FAIL: check_content_flags ($r)"; exit 1; }
echo "   check_content_flags: $r"
out=$(q -f content_flags_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL" | head -8; echo "FAIL: content_flags_test.sql"; exit 1; }
echo "$out" | grep -q "CONTENT FLAGS PASSED" || { echo "$out" | tail -5; echo "FAIL: did not pass"; exit 1; }
echo "   CONTENT FLAGS PASSED"
# the social-import wrapper still works underneath (its own test, on the migrated database). Its users have not agreed to the
# content rules, so a throwaway trigger (this sim only) records the agreement for every user it creates.
q -c "create or replace function public.tmp_accept_rules() returns trigger language plpgsql security definer as \$f\$ begin
        insert into public.user_content_standing (user_id, content_rules_accepted_at) values (new.id, now()) on conflict do nothing; return new; end \$f\$;
      create trigger tmp_accept_rules after insert on auth.users for each row execute function public.tmp_accept_rules()"
out=$(q -f social_flyer_import_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL" | head -8; echo "FAIL: social_flyer_import_test.sql after content_flags"; exit 1; }
echo "$out" | grep -q "SOCIAL FLYER IMPORT PASSED" || { echo "$out" | tail -5; echo "FAIL: social import test after content_flags"; exit 1; }
q -c "drop trigger tmp_accept_rules on auth.users; drop function public.tmp_accept_rules()"
echo "   social_flyer_import_test still passes on top"
for i in 1 2; do q -f $D/content_flags_undo.sql; done
r=$(q -At -c "select concat_ws('|', to_regclass('public.content_flags') is null, to_regclass('public.user_content_standing') is null,
  to_regclass('he_private.flyer_reads') is null, to_regprocedure('he_private.submit_flyer_paths(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)') is null,
  position('submit_flyer_core' in pg_get_functiondef('public.submit_flyer(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)'::regprocedure)) > 0,
  position('user_content_standing' in pg_get_functiondef('public.he_can_create(uuid)'::regprocedure)) = 0,
  has_function_privilege('authenticated', 'public.submit_flyer(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)', 'execute'),
  has_function_privilege('anon', 'public.submit_flyer(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)', 'execute'))")
[ "$r" = "t|t|t|t|t|t|t|f" ] || { echo "FAIL: undo left $r"; exit 1; }
r=$(q -At -f ../deploy/social-import/check_social_flyer_import.sql); [ "$r" = "ok|t|t|t|t" ] || { echo "FAIL: social import check after undo ($r)"; exit 1; }
echo "   undo: main's he_can_create and submit_flyer wrapper back, tables gone ($r)"
q -f $D/content_flags.sql
r=$(q -At -f $D/check_content_flags.sql); [ "$r" = "ok|t|t|t|t|t|t" ] || { echo "FAIL: check after undo + redo ($r)"; exit 1; }
echo "CONTENT FLAGS ALL OK ($r)"
