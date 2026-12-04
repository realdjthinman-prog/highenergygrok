-- Read-only. One text result. Expected: restricted: guard installed, core hidden from anon, anon can still call publish_event
select case
  when to_regprocedure('public.publish_event_core(jsonb,jsonb,jsonb,jsonb,boolean)') is not null
   and pg_get_functiondef('public.publish_event(jsonb,jsonb,jsonb,jsonb)'::regprocedure) like '%publish_event_core%'
   and not has_function_privilege('anon', 'public.publish_event_core(jsonb,jsonb,jsonb,jsonb,boolean)', 'execute')
   and has_function_privilege('anon', 'public.publish_event(jsonb,jsonb,jsonb,jsonb)', 'execute')
  then 'restricted: guard installed, core hidden from anon, anon can still call publish_event'
  else 'NOT RESTRICTED: run 20261206000000_restrict_anon_publish.sql'
end as anon_publish_status;
