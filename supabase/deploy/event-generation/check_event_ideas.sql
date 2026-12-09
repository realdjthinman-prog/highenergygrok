-- Read only. Expect: table_exists=t, rls_on=t, no_policies=t, anon_table=f, authenticated_table=f, anon_rpc=f, admin_rpcs=5, ideas = number generated.
select to_regclass('public.event_ideas') is not null                                         as table_exists,
       (select relrowsecurity from pg_class where oid = 'public.event_ideas'::regclass)      as rls_on,
       not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'event_ideas') as no_policies,
       has_table_privilege('anon', 'public.event_ideas', 'select')                            as anon_table,
       has_table_privilege('authenticated', 'public.event_ideas', 'select')                   as authenticated_table,
       has_function_privilege('anon', 'public.admin_list_event_ideas(text, integer)', 'execute') as anon_rpc,
       (select count(*) from pg_proc where proname in ('admin_event_idea_source', 'admin_insert_event_ideas', 'admin_list_event_ideas',
                                                       'admin_update_event_idea', 'admin_event_idea_options'))  as admin_rpcs,
       (select count(*) from public.event_ideas)                                               as ideas,
       (select count(*) filter (where status = 'new') from public.event_ideas)                 as ideas_new;
