-- Check for door_links.sql (read-only). One line: CHECK|f|f|f|f|f before it is applied, ok|t|t|t|t|t after.
--   1 the three tables exist   2 RLS is on for all three   3 the 15 functions exist
--   4 anon / authenticated can't run any of them (service_role only)   5 nobody but service_role can read the tables
select case when x.tables and x.rls and x.fns and x.locked and x.tbl_locked then 'ok' else 'CHECK' end
       || '|' || left(x.tables::text, 1) || '|' || left(x.rls::text, 1) || '|' || left(x.fns::text, 1) || '|' || left(coalesce(x.locked, false)::text, 1) || '|' || left(coalesce(x.tbl_locked, false)::text, 1) as door_links
from (
  select
    (select count(*) = 3 from pg_tables where schemaname = 'public' and tablename in ('door_links', 'door_codes', 'door_sessions')) as tables,
    (select count(*) = 3 from pg_tables where schemaname = 'public' and tablename in ('door_links', 'door_codes', 'door_sessions') and rowsecurity) as rls,
    (select count(*) = 15 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
       and p.proname in ('door_ctx_ends', 'door_ctx_ref', 'door_link_open', 'door_links_state', 'door_link_set', 'door_link_revoke', 'door_session_revoke',
                         'door_code_new', 'door_link_public', 'door_redeem', 'door_session_check', 'door_session_end', 'door_can_undo', 'tkt_guests_staff', 'door_activity')) as fns,
    (select count(*) = 15 and bool_and(not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute'))
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
       and p.proname in ('door_ctx_ends', 'door_ctx_ref', 'door_link_open', 'door_links_state', 'door_link_set', 'door_link_revoke', 'door_session_revoke',
                         'door_code_new', 'door_link_public', 'door_redeem', 'door_session_check', 'door_session_end', 'door_can_undo', 'tkt_guests_staff', 'door_activity')) as locked,
    (select count(*) = 3 and bool_and(not has_table_privilege('anon', c.oid, 'select') and not has_table_privilege('authenticated', c.oid, 'select'))
       from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname in ('door_links', 'door_codes', 'door_sessions')) as tbl_locked
) x;
