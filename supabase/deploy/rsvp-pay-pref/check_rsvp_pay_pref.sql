-- READ-ONLY. After running rsvp_pay_pref.sql: expect  ok | t | t | t | t | t | t
--   pay_column      reservations.pay_pref exists, nullable, and only allows 'now' / 'later' (or null)
--   reserve_ok      only the 6-argument rsvp_reserve exists (p_pay_pref defaults to null, so the old 5-argument call still works); service_role only
--   change_ok       rsvp_set_pay_pref exists (the guest changes their own choice), service_role only
--   reads_ok        rsvp_guests returns pay_now / pay_later totals; rsvp_mine and rsvp_ticket return pay_pref; service_role only
--   signed_in_only  rsvp_reserve still refuses a missing account
--   table_locked    RLS is on, no policy, anon and authenticated have no direct access to reservations
select 'ok' as status,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'reservations' and column_name = 'pay_pref' and is_nullable = 'YES')
    and exists (select 1 from pg_constraint where conname = 'reservations_pay_pref_check' and conrelid = 'public.reservations'::regclass
                  and pg_get_constraintdef(oid) like '%''now''%' and pg_get_constraintdef(oid) like '%''later''%') as pay_column,
  to_regprocedure('public.rsvp_reserve(uuid,text,text,integer,uuid)') is null
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.rsvp_reserve(uuid,text,text,integer,uuid,text)')
                  and 'p_pay_pref' = any (p.proargnames)
                  and has_function_privilege('service_role', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')) as reserve_ok,
  exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.rsvp_set_pay_pref(text,uuid,text)')
            and has_function_privilege('service_role', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')) as change_ok,
  (select count(*) = 3 from pg_proc p where p.oid in (to_regprocedure('public.rsvp_guests(uuid)'), to_regprocedure('public.rsvp_mine(uuid)'), to_regprocedure('public.rsvp_ticket(text)'))
            and pg_get_functiondef(p.oid) like '%pay_pref%'
            and has_function_privilege('service_role', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute'))
    and (select pg_get_functiondef(to_regprocedure('public.rsvp_guests(uuid)')) like '%pay_now%' and pg_get_functiondef(to_regprocedure('public.rsvp_guests(uuid)')) like '%pay_later%') as reads_ok,
  exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.rsvp_reserve(uuid,text,text,integer,uuid,text)') and pg_get_functiondef(p.oid) like '%unauthorized: Sign in first%') as signed_in_only,
  (select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.reservations')) is true
    and not exists (select 1 from pg_policy where polrelid = to_regclass('public.reservations'))
    and not (has_table_privilege('anon', 'public.reservations', 'select,insert,update,delete')
             or has_table_privilege('authenticated', 'public.reservations', 'select,insert,update,delete')) as table_locked;
