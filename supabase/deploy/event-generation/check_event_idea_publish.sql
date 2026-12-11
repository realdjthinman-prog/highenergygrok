-- Read only. Expect after event_idea_publish.sql: has_published_cols=3, status_allows_published=t, rpc=1, anon_rpc=f, list_has_published=t
-- (list_has_published is t only when at least one idea exists).
select (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'event_ideas'
          and column_name in ('published_event_id', 'published_at', 'published_by'))                                                          as has_published_cols,
       coalesce((select pg_get_constraintdef(oid) like '%published%' from pg_constraint where conname = 'event_ideas_status_check'), false)   as status_allows_published,
       (select count(*) from pg_proc where proname = 'admin_publish_event_idea')                                                               as rpc,
       has_function_privilege('anon', 'public.admin_publish_event_idea(uuid, text, boolean)', 'execute')                                      as anon_rpc,
       coalesce((public.admin_list_event_ideas('all', 1) -> 0) ? 'published_event_id', false)                                                  as list_has_published,
       (select count(*) from public.event_ideas where status = 'published')                                                                     as ideas_published;
