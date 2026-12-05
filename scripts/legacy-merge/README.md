# Legacy duplicate merge tooling
Regenerates `supabase/deploy/legacy_duplicate_merge*.sql` from the live rows (read only, public anon key; nothing is written to the database).
1. Save the public rows into `$MERGE_DATA` as `events.json`, `ep1.json`/`ep2.json` (event_people), `media.json`, `people.json`, `venues.json` (PostgREST `select=*`).
2. `node scripts/legacy-merge/fingerprint-events.mjs` -> `fps.json` (downloads the public flyers).
3. `python3 scripts/legacy-merge/gen.py` -> the four deploy files and the report. `python3 scripts/legacy-merge/mkload.py` makes `load_real.sql` for the local test.
4. `PGHOST=/tmp PGPORT=54341 PGUSER=postgres supabase/tests/run_legacy_merge.sh` runs both scenarios (before and after the 2026-12-09 migrations).
Data files hold real rows; they stay outside the repo.
