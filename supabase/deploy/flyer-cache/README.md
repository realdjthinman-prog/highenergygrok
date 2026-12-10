# Flyer read cache

Run order (nothing here is live until you paste it):
1. `flyer_analysis_cache.sql` (same as `supabase/migrations/20261230000000_flyer_analysis_cache.sql`)
2. `check_flyer_analysis_cache.sql` -> `status = ok`
3. Redeploy the `analyse-flyer` edge function (`supabase/deploy/analyse-flyer.single-file.ts`, built by `build_analyse_flyer.sh`). Until the SQL is in, the new function treats the missing cache as a miss and works as before.

Undo: `flyer_analysis_cache_undo.sql` (drops the table and both functions). To stop using the cache without touching SQL, set the edge function secret `FLYER_CACHE=off`. TTL: `FLYER_CACHE_TTL_DAYS` (default 30).
Savings so far: `select cache_rows, hits_total from` the check query (hits_total = AI reads saved).
