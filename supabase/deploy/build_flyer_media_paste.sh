#!/usr/bin/env bash
# Rebuilds supabase/deploy/flyer_media_paste.sql (bucket step + migration + check). Usage: bash supabase/deploy/build_flyer_media_paste.sh
set -euo pipefail
cd "$(dirname "$0")"
cat flyer_media_head.sql ../migrations/20261208000000_flyer_media.sql flyer_media_check.sql > flyer_media_paste.sql
echo "wrote supabase/deploy/flyer_media_paste.sql"
