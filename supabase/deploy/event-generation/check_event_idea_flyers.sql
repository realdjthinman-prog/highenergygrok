-- Read only. Expect after event_idea_flyers.sql: has_flyer_url=t, has_flyers=t, rpcs=2, anon_set=f, anon_styles=f, list_has_flyers=t
-- (list_has_flyers is t only when at least one idea exists; it reads the first row of admin_list_event_ideas as the SQL editor role).
select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'event_ideas' and column_name = 'flyer_url') as has_flyer_url,
       exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'event_ideas' and column_name = 'flyers')    as has_flyers,
       (select count(*) from pg_proc where proname in ('admin_set_idea_flyer', 'admin_idea_flyer_styles'))                                          as rpcs,
       has_function_privilege('anon', 'public.admin_set_idea_flyer(uuid, text, jsonb)', 'execute')                                                   as anon_set,
       has_function_privilege('anon', 'public.admin_idea_flyer_styles(uuid)', 'execute')                                                             as anon_styles,
       coalesce((public.admin_list_event_ideas('all', 1) -> 0) ? 'flyers', false)                                                                    as list_has_flyers,
       (select count(*) from public.event_ideas where flyer_url is not null)                                                                         as ideas_with_flyer;
