-- Read-only check after share_attribution.sql. Expect: t|t|t|t|t|t  (table, RLS on, no app access to the table, share_touch for signed-in users only, admin + my functions, report not callable by the app).
select
  to_regclass('public.share_touches') is not null as table_ok,
  coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.share_touches')), false) as rls_on,
  to_regclass('public.share_touches') is not null and not (has_table_privilege('anon', 'public.share_touches', 'select') or has_table_privilege('authenticated', 'public.share_touches', 'select')
       or has_table_privilege('anon', 'public.share_touches', 'insert') or has_table_privilege('authenticated', 'public.share_touches', 'insert')) as no_table_access,
  coalesce(has_function_privilege('authenticated', 'public.share_touch(uuid,text,text,text,timestamptz)', 'execute') and not has_function_privilege('anon', 'public.share_touch(uuid,text,text,text,timestamptz)', 'execute'), false) as touch_signed_in_only,
  coalesce(has_function_privilege('authenticated', 'public.admin_share_breakdown(int,uuid)', 'execute') and not has_function_privilege('anon', 'public.admin_share_breakdown(int,uuid)', 'execute')
       and has_function_privilege('authenticated', 'public.my_share_stats(int,uuid)', 'execute') and not has_function_privilege('anon', 'public.my_share_stats(int,uuid)', 'execute'), false) as report_fns_ok,
  coalesce(not has_function_privilege('authenticated', 'public.he_share_report(int,uuid,uuid)', 'execute') and not has_function_privilege('anon', 'public.he_share_report(int,uuid,uuid)', 'execute'), false) as report_core_private;
