-- If this errors with "relation he_private.flyer_analysis_cache does not exist", the table is not there yet: paste flyer_analysis_cache.sql first.
-- Read-only. One row. Expected after flyer_analysis_cache.sql: status = ok. rows / hits_total are 0 until the edge function (with the cache) is deployed
-- and a flyer is read; after that rows grows by one per distinct flyer read and hits_total counts the AI calls saved.
select case
  when to_regclass('he_private.flyer_analysis_cache') is null
    or to_regprocedure('public.he_flyer_cache_get(text,text,integer)') is null
    or to_regprocedure('public.he_flyer_cache_put(text,jsonb,text,text,uuid,integer)') is null
  then 'MISSING: paste supabase/deploy/flyer-cache/flyer_analysis_cache.sql'
  when not (select relrowsecurity from pg_class where oid = 'he_private.flyer_analysis_cache'::regclass)
  then 'RLS OFF: re-paste flyer_analysis_cache.sql'
  when has_table_privilege('anon', 'he_private.flyer_analysis_cache', 'select') or has_table_privilege('authenticated', 'he_private.flyer_analysis_cache', 'select')
    or has_table_privilege('authenticated', 'he_private.flyer_analysis_cache', 'insert')
    or has_function_privilege('anon', 'public.he_flyer_cache_get(text,text,integer)', 'execute')
    or has_function_privilege('authenticated', 'public.he_flyer_cache_get(text,text,integer)', 'execute')
    or has_function_privilege('anon', 'public.he_flyer_cache_put(text,jsonb,text,text,uuid,integer)', 'execute')
    or has_function_privilege('authenticated', 'public.he_flyer_cache_put(text,jsonb,text,text,uuid,integer)', 'execute')
  then 'TOO OPEN: re-paste flyer_analysis_cache.sql'
  when not has_function_privilege('service_role', 'public.he_flyer_cache_get(text,text,integer)', 'execute')
    or not has_function_privilege('service_role', 'public.he_flyer_cache_put(text,jsonb,text,text,uuid,integer)', 'execute')
  then 'BROKEN GRANTS: re-paste flyer_analysis_cache.sql'
  else 'ok' end as status,
  (select count(*) from he_private.flyer_analysis_cache) as cache_rows,
  (select coalesce(sum(hits), 0) from he_private.flyer_analysis_cache) as hits_total,
  (select count(distinct prompt_version) from he_private.flyer_analysis_cache) as prompt_versions,
  (select min(created_at) from he_private.flyer_analysis_cache) as oldest_row;
