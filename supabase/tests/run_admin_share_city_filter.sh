#!/usr/bin/env bash
# City filter for admin share tools (20270209000000_admin_share_city_filter.sql): builds the abuse-protection sim
# (which includes admin social posting + moderation), adds the city migration twice, re-runs the social posting test,
# then runs admin_share_city_filter_test.sql.
# Usage: PGHOST=/var/run/postgresql PGUSER=postgres supabase/tests/run_admin_share_city_filter.sh
# Never point this at a real Supabase project: the stub drops the public, auth and storage schemas.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
export DB=${DB:-hecg_admin_share_city}
bash run_abuse_protection.sh >/dev/null
M=../migrations
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
for i in 1 2; do out=$(q -f $M/20270209000000_admin_share_city_filter.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: city filter migration (run $i)"; exit 1; }; done
echo "   admin_share_city_filter: ok (twice)"
out=$(q -f admin_social_posting_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL" | head -8; echo "FAIL: admin_social_posting_test.sql after city migration"; exit 1; }
echo "$out" | grep "PASSED"
out=$(q -f admin_share_city_filter_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL" | head -8; echo "FAIL: admin_share_city_filter_test.sql"; exit 1; }
echo "$out" | grep -q "ADMIN SHARE CITY FILTER PASSED" || { echo "$out" | tail -5; echo "FAIL: did not pass"; exit 1; }
echo "ADMIN SHARE CITY FILTER ALL OK"
