#!/usr/bin/env bash
# Generates supabase/deploy/release-2026-12-05/diag_merge_skips.sql: a READ-ONLY look at why the legacy merge skipped groups.
# The group list (ids, row guards, labels) is taken from supabase/deploy/legacy_duplicate_merge.sql so it cannot drift.
# Writes nothing to real tables (only two temp tables that vanish with the session).
set -euo pipefail
D=$(cd "$(dirname "$0")" && pwd)
python3 - "$D" <<'PY'
import re, sys
D = sys.argv[1]
src = open(D + '/legacy_duplicate_merge.sql').read()
pat = re.compile(r"select he_private\.merge_group_safe\('([0-9a-f-]{36})'::uuid, array\[([^\]]*)\]::uuid\[\], '(\{[^']*\})'::jsonb, '(?:[^']|'')*'::jsonb, '[^']*', '((?:[^']|'')*)'\);")
groups = pat.findall(src)
assert len(groups) == src.count('select he_private.merge_group_safe('), 'a merge call was not parsed'
rows = ',\n'.join("  ('%s'::uuid, array[%s]::uuid[], '%s'::jsonb, '%s')" % (k, c, g, l) for k, c, g, l in groups)
tpl = open(D + '/diag_merge_skips.template.sql').read()
out = tpl.replace('@@PLAN_ROWS@@', rows).replace('@@N_GROUPS@@', str(len(groups)))
open(D + '/release-2026-12-05/diag_merge_skips.sql', 'w').write(out)
print('diag_merge_skips.sql:', len(groups), 'groups,', len(out), 'bytes')
PY
