-- Check: expect one row, table_exists = true, rls_on = true, anon_can_read = false, authenticated_can_read = false.
select to_regclass('public.ticket_share_names') is not null as table_exists,
       (select relrowsecurity from pg_class where oid = to_regclass('public.ticket_share_names')) as rls_on,
       has_table_privilege('anon', 'public.ticket_share_names', 'select') as anon_can_read,
       has_table_privilege('authenticated', 'public.ticket_share_names', 'select') as authenticated_can_read,
       (select count(*) from public.ticket_share_names) as saved_names;
