-- Read-only check for 20270110000000_user_profiles_phase2.sql. Changes nothing.
-- Before the update: CHECK|f|f|f|f|f|f|f. After: ok|t|t|t|t|t|t|t
--   venue_managers locked (RLS on, no client grants) | claim columns on role_requests | party_requests keeps a deleted account's booking |
--   venue functions | guest_cards | account functions (check, release, anonymize server-only, export) | admin_list_role_requests returns the claimed venue
select case when to_regclass('public.venue_managers') is not null then 'ok' else 'CHECK' end,
       coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.venue_managers')), false)
         and (to_regclass('public.venue_managers') is null or not has_table_privilege('authenticated', 'public.venue_managers', 'select')),
       exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'role_requests' and column_name = 'venue_id')
         and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'role_requests' and column_name = 'new_venue'),
       exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'party_requests' and column_name = 'user_id' and is_nullable = 'YES')
         and exists (select 1 from pg_constraint where conname = 'party_requests_user_id_fkey' and confdeltype = 'n'),
       to_regprocedure('public.venue_page_search(text)') is not null and to_regprocedure('public.request_venue_claim(uuid,jsonb,text,text)') is not null
         and to_regprocedure('public.my_venues()') is not null and to_regprocedure('public.venue_update(uuid,jsonb)') is not null,
       to_regprocedure('public.guest_cards(text,uuid)') is not null,
       to_regprocedure('public.account_delete_check()') is not null and to_regprocedure('public.release_my_page(text,uuid)') is not null
         and to_regprocedure('public.my_data_export()') is not null and to_regprocedure('public.account_anonymize(uuid)') is not null
         and not has_function_privilege('authenticated', 'public.account_anonymize(uuid)', 'execute'),
       exists (select 1 from pg_proc where proname = 'admin_list_role_requests' and 'venue_id' = any(proargnames));
