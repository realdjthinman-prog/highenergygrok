-- READ-ONLY. After running rsvp_login.sql: expect  ok | t | t | t | t | t | t
--   user_column     reservations.user_id exists and points to auth.users (on delete set null)
--   user_unique     one reservation per account per event (partial unique index)
--   signed_in_only  the old 4-argument rsvp_reserve is gone; the 5-argument one exists, refuses a missing account, service_role only
--   mine_private    rsvp_mine exists, service_role only
--   table_locked    RLS is on and there is NO policy on reservations
--   anon_blocked    anon and authenticated have no privilege at all on reservations
select 'ok' as status,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'reservations' and column_name = 'user_id' and data_type = 'uuid')
    and exists (select 1 from pg_constraint where conname = 'reservations_user_id_fkey' and conrelid = 'public.reservations'::regclass
                  and confrelid = 'auth.users'::regclass and confdeltype = 'n') as user_column,
  exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'reservations' and indexname = 'reservations_event_user_uniq'
            and indexdef like 'CREATE UNIQUE INDEX%' and indexdef like '%WHERE (user_id IS NOT NULL)%') as user_unique,
  to_regprocedure('public.rsvp_reserve(uuid,text,text,integer)') is null
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.rsvp_reserve(uuid,text,text,integer,uuid)')
                  and pg_get_functiondef(p.oid) like '%unauthorized: Sign in first%'
                  and has_function_privilege('service_role', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')) as signed_in_only,
  exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.rsvp_mine(uuid)')
            and has_function_privilege('service_role', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')) as mine_private,
  (select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.reservations')) is true
    and not exists (select 1 from pg_policy where polrelid = to_regclass('public.reservations')) as table_locked,
  not (has_table_privilege('anon', 'public.reservations', 'select,insert,update,delete')
       or has_table_privilege('authenticated', 'public.reservations', 'select,insert,update,delete')) as anon_blocked;
