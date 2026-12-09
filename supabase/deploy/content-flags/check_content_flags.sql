-- READ-ONLY. After running content_flags.sql: expect  ok | t | t | t | t | t | t
--   tables_locked    user_content_standing (own-row read only), content_flags and he_private.flyer_reads: RLS on, no client writes,
--                    no client access at all to content_flags / flyer_reads
--   gate_suspends    he_can_create refuses a suspended account (the create gate, storage policy, analyse-flyer, media-upload)
--   submit_checks    public.submit_flyer checks suspension, the content rules and the flyer read, then calls
--                    he_private.submit_flyer_paths (the social-import wrapper); anon cannot call it
--   reads_service    he_record_flyer_read exists and only service_role may call it (the analyse-flyer edge function)
--   user_rpcs        accept_content_rules, my_content_standing, report_event: signed-in users only, not anon
--   admin_rpcs       admin_list_flags, admin_review_flag, admin_set_posting exist (they refuse non-admins inside)
select 'ok' as status,
  (select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.user_content_standing')) is true
    and (select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.content_flags')) is true
    and (select c.relrowsecurity from pg_class c where c.oid = to_regclass('he_private.flyer_reads')) is true
    and not has_table_privilege('authenticated', 'public.user_content_standing', 'insert,update,delete')
    and not has_table_privilege('anon', 'public.user_content_standing', 'select')
    and not has_table_privilege('authenticated', 'public.content_flags', 'select,insert,update,delete')
    and not has_table_privilege('anon', 'public.content_flags', 'select,insert,update,delete')
    and not has_schema_privilege('authenticated', 'he_private', 'usage') as tables_locked,
  position('user_content_standing' in pg_get_functiondef('public.he_can_create(uuid)'::regprocedure)) > 0 as gate_suspends,
  to_regprocedure('he_private.submit_flyer_paths(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)') is not null
    and pg_get_functiondef('public.submit_flyer(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)'::regprocedure) like '%content_blocked%'
    and pg_get_functiondef('public.submit_flyer(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)'::regprocedure) like '%submit_flyer_paths%'
    and has_function_privilege('authenticated', 'public.submit_flyer(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)', 'execute')
    and not has_function_privilege('anon', 'public.submit_flyer(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)', 'execute') as submit_checks,
  has_function_privilege('service_role', 'public.he_record_flyer_read(uuid,jsonb,integer,text,uuid)', 'execute')
    and not has_function_privilege('authenticated', 'public.he_record_flyer_read(uuid,jsonb,integer,text,uuid)', 'execute')
    and not has_function_privilege('anon', 'public.he_record_flyer_read(uuid,jsonb,integer,text,uuid)', 'execute') as reads_service,
  has_function_privilege('authenticated', 'public.accept_content_rules()', 'execute')
    and has_function_privilege('authenticated', 'public.my_content_standing()', 'execute')
    and has_function_privilege('authenticated', 'public.report_event(uuid,text)', 'execute')
    and not has_function_privilege('anon', 'public.report_event(uuid,text)', 'execute')
    and not has_function_privilege('anon', 'public.accept_content_rules()', 'execute') as user_rpcs,
  to_regprocedure('public.admin_list_flags(text,integer,integer)') is not null
    and to_regprocedure('public.admin_review_flag(uuid,text,text)') is not null
    and to_regprocedure('public.admin_set_posting(uuid,boolean,text)') is not null
    and not has_function_privilege('anon', 'public.admin_review_flag(uuid,text,text)', 'execute') as admin_rpcs;
