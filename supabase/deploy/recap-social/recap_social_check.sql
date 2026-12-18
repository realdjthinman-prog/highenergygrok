-- Read-only verification for recap_social.sql. Safe to run before it is applied (reports f / no rows).
select 'table_recap_comments' as check_name, to_regclass('public.recap_comments') is not null as ok;

select 'rls_enabled' as check_name, relrowsecurity as ok
  from pg_class where oid = to_regclass('public.recap_comments');

select 'table_locked_from_clients' as check_name,
       case when to_regclass('public.recap_comments') is null then false else
       not has_table_privilege('anon', 'public.recap_comments', 'select')
       and not has_table_privilege('authenticated', 'public.recap_comments', 'select')
       and not has_table_privilege('authenticated', 'public.recap_comments', 'insert') end as ok;

select 'functions' as check_name, p.proname as fn,
       has_function_privilege('anon', p.oid, 'execute') as anon_exec,
       has_function_privilege('authenticated', p.oid, 'execute') as auth_exec
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('list_recap_comments', 'add_recap_comment', 'delete_recap_comment', 'list_event_going_counts')
 order by fn;
-- expect after apply: list_event_going_counts t/t, list_recap_comments t/t, add_recap_comment f/t, delete_recap_comment f/t
