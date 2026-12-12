-- Read-only. Every `ok` should be true after flyer_inactive_match.sql (the migration 20261231250000_flyer_inactive_match.sql).
-- Before applying, most are false. (Safe to run before: a missing function gives false, not an error.)
select * from (values
  ('new functions exist',
     to_regprocedure('public.he_event_inactive_reasons(uuid)') is not null and to_regprocedure('public.he_cand_flag(jsonb)') is not null
     and to_regprocedure('public.he_can_reactivate_event(uuid)') is not null and to_regprocedure('public.reactivate_event(uuid,text)') is not null),
  ('he_find_candidate flags inactive events',
     coalesce((select prosrc like '%he_cand_flag%' from pg_proc where oid = to_regprocedure('public.he_find_candidate(jsonb,jsonb,jsonb,jsonb)')), false)),
  ('submit_flyer_core asks about inactive events and handles the reactivate choice',
     coalesce((select prosrc like '%ask_inactive%' and prosrc like '%he_can_reactivate_event%' and prosrc like '%act = ''reactivate''%' from pg_proc where oid = to_regprocedure('he_private.submit_flyer_core(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)')), false)),
  ('reactivate_event writes the audit log and checks the caller',
     coalesce((select prosrc like '%he_audit(''reactivate_event''%' and prosrc like '%he_can_reactivate_event%' from pg_proc where oid = to_regprocedure('public.reactivate_event(uuid,text)')), false)),
  ('reactivate_event is internal (service role only)',
     case when to_regprocedure('public.reactivate_event(uuid,text)') is null then false
          else has_function_privilege('service_role', 'public.reactivate_event(uuid,text)', 'execute')
               and not has_function_privilege('authenticated', 'public.reactivate_event(uuid,text)', 'execute') and not has_function_privilege('anon', 'public.reactivate_event(uuid,text)', 'execute') end),
  ('helpers are internal (not callable by clients)',
     case when to_regprocedure('public.he_event_inactive_reasons(uuid)') is null or to_regprocedure('public.he_cand_flag(jsonb)') is null or to_regprocedure('public.he_can_reactivate_event(uuid)') is null then false
          else not has_function_privilege('authenticated', 'public.he_event_inactive_reasons(uuid)', 'execute') and not has_function_privilege('anon', 'public.he_event_inactive_reasons(uuid)', 'execute')
               and not has_function_privilege('authenticated', 'public.he_cand_flag(jsonb)', 'execute') and not has_function_privilege('authenticated', 'public.he_can_reactivate_event(uuid)', 'execute') end),
  ('submit_flyer is still callable by signed-in users',
     has_function_privilege('authenticated', 'public.submit_flyer(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)', 'execute'))
) as t(check_name, ok);
