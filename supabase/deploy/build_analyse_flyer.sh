#!/usr/bin/env bash
# Rebuilds supabase/deploy/analyse-flyer.single-file.ts (one file to paste into the Supabase dashboard editor).
# Usage (repo root, after npm install): bash supabase/deploy/build_analyse_flyer.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
out=supabase/deploy/analyse-flyer.single-file.ts
node_modules/.bin/esbuild supabase/functions/analyse-flyer/index.ts --bundle --format=esm --platform=neutral --target=es2022 \
  '--external:npm:*' '--external:jsr:*' --log-level=warning --outfile=/tmp/analyse-flyer.bundle.ts
{ echo "// analyse-flyer — single-file build for pasting into the Supabase dashboard editor (Edge Functions → analyse-flyer → Code)."
  echo "// GENERATED from supabase/functions/analyse-flyer + _shared by supabase/deploy/build_analyse_flyer.sh. Do not edit by hand."
  echo "// @ts-nocheck  (type-checked from the source files; the bundle is plain JS)"; echo; cat /tmp/analyse-flyer.bundle.ts; } > "$out"
echo "wrote $out"
