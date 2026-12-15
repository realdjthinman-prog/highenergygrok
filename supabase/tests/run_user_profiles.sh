#!/usr/bin/env bash
# User profiles phase 1 (deploy/user-profiles) on the LIVE-like schema: builds the e-mail base (run_email_reminders.sh: engine, packages, passes,
# roles, content flags, e-mail), adds people_media (person_managers) and the auth columns real Supabase has (phone, raw_user_meta_data), then:
# check (before), the file twice, the migration mirror (cmp), check (after), user_profiles_test.sql, undo twice, check (back to CHECK), the file again.
# Usage: PGHOST=/tmp PGPORT=54361 PGUSER=postgres supabase/tests/run_user_profiles.sh
# Never point this at a real Supabase project: the stub drops the public, auth and storage schemas.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
export DB=${DB:-hecg_email_reminders}
D=../deploy/user-profiles; M=../migrations
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
if [ -z "${PROFILES_BASE_READY:-}" ]; then bash run_email_reminders.sh >/dev/null; fi
q -c "alter table auth.users add column if not exists raw_user_meta_data jsonb not null default '{}'::jsonb; alter table auth.users add column if not exists phone text" >/dev/null
q -f $M/20270102000000_people_media.sql >/dev/null
q -f $M/20261211000000_people_public_read.sql >/dev/null   # prod's column-level read of people (auth_user_id stays private)
q -f $D/user_profiles_undo.sql >/dev/null 2>&1 || true   # a re-run on the same database: start from the pre-change state (the run ends with the change applied)
echo "   base: e-mail base + people_media + people_public_read"
cmp -s $D/user_profiles.sql $M/20270109000000_user_profiles.sql || { echo "FAIL: $M/20270109000000_user_profiles.sql differs from $D/user_profiles.sql"; exit 1; }
r=$(q -At -f $D/check_user_profiles.sql); [ "$r" = "CHECK|f|f|f|f|f|f|f|f" ] || { echo "FAIL: check before ($r)"; exit 1; }
for run in 1 2; do out=$(q -At -f $D/user_profiles.sql 2>&1) || { echo "$out" | tail -8; echo "FAIL: user_profiles.sql (run $run)"; exit 1; }; done
r=$(q -At -f $D/check_user_profiles.sql); [ "$r" = "ok|t|t|t|t|t|t|t|t" ] || { echo "FAIL: check after ($r)"; exit 1; }
echo "   user_profiles.sql: ok (twice), check: $r"
out=$(q -f user_profiles_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL|LINE" | head -12; echo "FAIL: user_profiles_test.sql"; exit 1; }
echo "$out" | grep -q "USER PROFILES PASSED" || { echo "$out" | tail -5; echo "FAIL: did not pass"; exit 1; }
echo "   $(echo "$out" | grep 'USER PROFILES PASSED')"
r=$(q -At -c "select concat_ws('|', has_table_privilege('anon','public.profiles','select'), has_table_privilege('authenticated','public.profiles','select'),
  has_table_privilege('authenticated','public.profiles','update'), has_table_privilege('anon','public.genre_options','select'),
  has_table_privilege('authenticated','public.genre_options','insert'), has_function_privilege('authenticated','public.profile_set_avatar(uuid,text,text,jsonb,text)','execute'),
  has_function_privilege('anon','public.my_profile()','execute'), has_function_privilege('authenticated','public.save_my_profile(jsonb)','execute'),
  has_function_privilege('anon','public.dj_page_search(text)','execute'), has_function_privilege('authenticated','public.he_user_contact(uuid)','execute'),
  has_column_privilege('anon','public.people','handle','select'), has_column_privilege('anon','public.people','auth_user_id','select'))")
[ "$r" = "f|f|f|t|f|f|f|t|f|f|t|f" ] || { echo "FAIL: grants $r"; exit 1; }
echo "   grants: profiles only through functions, genres readable, avatar setter server-only, handle public, auth_user_id private ($r)"
for run in 1 2; do out=$(q -At -f $D/user_profiles_undo.sql 2>&1) || { echo "$out" | tail -8; echo "FAIL: undo (run $run)"; exit 1; }; done
r=$(q -At -f $D/check_user_profiles.sql); [ "$r" = "CHECK|f|f|f|f|f|f|f|f" ] || { echo "FAIL: undo left things behind ($r)"; exit 1; }
r2=$(q -At -c "select concat_ws('|', (select count(*) from pg_proc where proname in ('my_profile','save_my_profile','request_dj_role','he_user_contact','profile_set_avatar')),
  (select count(*) from pg_proc where proname = 'admin_list_role_requests' and 'person_id' = any(proargnames)),
  has_function_privilege('authenticated','public.admin_list_role_requests(text,integer,integer)','execute'), has_function_privilege('anon','public.admin_list_flags(text,integer,integer)','execute'))")
[ "$r2" = "0|0|t|f" ] || { echo "FAIL: undo functions $r2"; exit 1; }
echo "   undo (twice): back to CHECK, original functions and grants ($r, $r2)"
q -At -f $D/user_profiles.sql >/dev/null
r=$(q -At -f $D/check_user_profiles.sql); [ "$r" = "ok|t|t|t|t|t|t|t|t" ] || { echo "FAIL: check after undo + redo ($r)"; exit 1; }
echo "USER PROFILES ALL OK ($r)"
