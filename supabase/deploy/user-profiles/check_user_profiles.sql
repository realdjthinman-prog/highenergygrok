-- Read-only check for 20270109000000_user_profiles.sql. Changes nothing.
-- Before the update: CHECK|f|f|f|f|f|f|f|f. After: ok|t|t|t|t|t|t|t|t
--   profiles locked (RLS on, no client grants) | 5 genres | 'dj' allowed in user_roles + role_requests | claim columns | people.handle filled |
--   content_flags.subject | profile + DJ functions | admin_list_role_requests returns the claimed page | phone users' contact in the admin lists
select case when to_regclass('public.profiles') is not null and to_regclass('public.genre_options') is not null then 'ok' else 'CHECK' end,
       coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.profiles')), false)
         and (to_regclass('public.profiles') is null or not has_table_privilege('authenticated', 'public.profiles', 'select')),
       case when to_regclass('public.genre_options') is null then false
            else (xpath('/row/n/text()', query_to_xml('select count(*) as n from public.genre_options where active', false, true, '')))[1]::text = '5' end,
       exists (select 1 from pg_constraint where conname = 'user_roles_role_check' and pg_get_constraintdef(oid) like '%dj%')
         and exists (select 1 from pg_constraint where conname = 'role_requests_role_check' and pg_get_constraintdef(oid) like '%dj%'),
       exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'role_requests' and column_name = 'person_id')
         and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'role_requests' and column_name = 'new_name'),
       exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'people' and column_name = 'handle')
         and to_regclass('public.people_handle_key') is not null,
       exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'content_flags' and column_name = 'subject'),
       to_regprocedure('public.my_profile()') is not null and to_regprocedure('public.save_my_profile(jsonb)') is not null
         and to_regprocedure('public.request_dj_role(text,uuid,text,text)') is not null and to_regprocedure('public.profile_set_avatar(uuid,text,text,jsonb,text)') is not null
         and to_regprocedure('public.dj_page_search(text)') is not null,
       exists (select 1 from pg_proc where proname = 'admin_list_role_requests' and 'person_id' = any(proargnames))
         and to_regprocedure('public.he_user_contact(uuid)') is not null;
