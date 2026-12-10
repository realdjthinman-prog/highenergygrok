-- Flyer read cache: undo flyer_analysis_cache.sql. Paste the whole file in the Supabase SQL editor. Safe to re-run.
-- Drops the two functions and the cache table (every stored read is forgotten; the next read of each flyer is a paid read again).
-- Nothing else is touched (he_private and its other tables stay). If the edge function with the cache is still deployed, it simply
-- treats the missing functions as a miss and keeps working; set FLYER_CACHE=off to stop it trying.
drop function if exists public.he_flyer_cache_get(text, text, integer);
drop function if exists public.he_flyer_cache_put(text, jsonb, text, text, uuid, integer);
drop table if exists he_private.flyer_analysis_cache;
