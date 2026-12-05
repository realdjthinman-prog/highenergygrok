-- Read-only. One text result. Expected: restricted: guard installed, core hidden from anon, anon can still call publish_event
-- After series auto-detect (20261207100000) wraps publish_event, the guard still lives in publish_event_gated
-- (which calls publish_event_core). This check accepts both shapes. The restriction itself is unchanged.
-- After sign-in (20261209000000_auth_ownership.sql) anon cannot call publish_event at all; posting is submit_flyer
-- (signed-in only). That shape reports 'signed-in only: ...'.
select case
  when to_regprocedure('public.submit_flyer(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)') is not null
   and not has_function_privilege('anon', 'public.publish_event(jsonb,jsonb,jsonb,jsonb)', 'execute')
   and not has_function_privilege('anon', 'public.submit_flyer(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)', 'execute')
   and not has_table_privilege('anon', 'public.events', 'insert')
  then 'signed-in only: anon cannot publish; submit_flyer requires a signed-in user'
  when to_regprocedure('public.submit_flyer(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)') is not null
  then 'NOT RESTRICTED: anon can publish again (20261206 or the series migration was re-run): re-run 20261209000000_auth_ownership.sql'
  when to_regprocedure('public.publish_event_core(jsonb,jsonb,jsonb,jsonb,boolean)') is not null
   and not has_function_privilege('anon', 'public.publish_event_core(jsonb,jsonb,jsonb,jsonb,boolean)', 'execute')
   and has_function_privilege('anon', 'public.publish_event(jsonb,jsonb,jsonb,jsonb)', 'execute')
   and (
        pg_get_functiondef(to_regprocedure('public.publish_event(jsonb,jsonb,jsonb,jsonb)')) like '%publish_event_core%'
        or (
          to_regprocedure('public.publish_event_gated(jsonb,jsonb,jsonb,jsonb)') is not null
          and pg_get_functiondef(to_regprocedure('public.publish_event_gated(jsonb,jsonb,jsonb,jsonb)')) like '%publish_event_core%'
          and pg_get_functiondef(to_regprocedure('public.publish_event(jsonb,jsonb,jsonb,jsonb)')) like '%he.series_auto%'
          and not has_function_privilege('anon', 'public.publish_event_gated(jsonb,jsonb,jsonb,jsonb)', 'execute')
        )
       )
  then 'restricted: guard installed, core hidden from anon, anon can still call publish_event'
  else 'NOT RESTRICTED: run 20261206000000_restrict_anon_publish.sql'
end as anon_publish_status;
