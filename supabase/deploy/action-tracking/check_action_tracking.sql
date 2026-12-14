-- Read-only check after action_tracking.sql. Expect: table_ok t, rls_on t, anon_no_table_access t, track_anon_exec t, admin_fns_not_anon t.
select
  to_regclass('public.action_events') is not null as table_ok,
  coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.action_events')), false) as rls_on,
  not (has_table_privilege('anon', 'public.action_events', 'select') or has_table_privilege('authenticated', 'public.action_events', 'select')
       or has_table_privilege('anon', 'public.action_events', 'insert') or has_table_privilege('authenticated', 'public.action_events', 'insert')) as anon_no_table_access,
  has_function_privilege('anon', 'public.track_action(text,uuid,text,text,text)', 'execute')
    and has_function_privilege('authenticated', 'public.track_action(text,uuid,text,text,text)', 'execute') as track_anon_exec,
  not has_function_privilege('anon', 'public.admin_action_summary(int)', 'execute')
    and not has_function_privilege('anon', 'public.admin_action_top_events(text,int,int)', 'execute') as admin_fns_not_anon;
