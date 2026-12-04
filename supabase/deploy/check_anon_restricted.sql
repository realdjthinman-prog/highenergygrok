-- Read-only. One text result. Expected: restricted: guard installed, core hidden from anon, anon can still call publish_event
-- After series auto-detect (20261207100000) wraps publish_event, the guard still lives in publish_event_gated
-- (which calls publish_event_core). This check accepts both shapes. The restriction itself is unchanged.
select case
  when to_regprocedure('public.publish_event_core(jsonb,jsonb,jsonb,jsonb,boolean)') is not null
   and not has_function_privilege('anon', 'public.publish_event_core(jsonb,jsonb,jsonb,jsonb,boolean)', 'execute')
   and has_function_privilege('anon', 'public.publish_event(jsonb,jsonb,jsonb,jsonb)', 'execute')
   and (
        pg_get_functiondef('public.publish_event(jsonb,jsonb,jsonb,jsonb)'::regprocedure) like '%publish_event_core%'
        or (
          to_regprocedure('public.publish_event_gated(jsonb,jsonb,jsonb,jsonb)') is not null
          and pg_get_functiondef('public.publish_event_gated(jsonb,jsonb,jsonb,jsonb)'::regprocedure) like '%publish_event_core%'
          and pg_get_functiondef('public.publish_event(jsonb,jsonb,jsonb,jsonb)'::regprocedure) like '%he.series_auto%'
          and not has_function_privilege('anon', 'public.publish_event_gated(jsonb,jsonb,jsonb,jsonb)', 'execute')
        )
       )
  then 'restricted: guard installed, core hidden from anon, anon can still call publish_event'
  else 'NOT RESTRICTED: run 20261206000000_restrict_anon_publish.sql'
end as anon_publish_status;
