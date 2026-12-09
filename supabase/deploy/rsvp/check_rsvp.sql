-- READ-ONLY. After running rsvp.sql: expect  ok | t | t | t | t | t | t
--   columns       events.rsvp_enabled (boolean, default false), events.rsvp_capacity and events.rsvp_perk (text) exist
--   table_locked  reservations exists, RLS is on, and there is NO policy on it
--   anon_blocked  anon and authenticated have no privilege at all on reservations
--   fns_private   the four rsvp_* functions exist and only service_role may execute them
--   editable      he_editable_columns() lists rsvp_enabled, rsvp_capacity and rsvp_perk
--   none_enabled  no event has RSVP on yet (every event behaves exactly as before)
select 'ok' as status,
  (select count(*) = 3 from information_schema.columns where table_schema = 'public' and table_name = 'events'
      and ((column_name = 'rsvp_enabled' and data_type = 'boolean' and column_default = 'false') or (column_name = 'rsvp_capacity' and data_type = 'integer') or (column_name = 'rsvp_perk' and data_type = 'text'))) as columns,
  (select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.reservations')) is true
    and not exists (select 1 from pg_policy where polrelid = to_regclass('public.reservations')) as table_locked,
  not (has_table_privilege('anon', 'public.reservations', 'select,insert,update,delete')
       or has_table_privilege('authenticated', 'public.reservations', 'select,insert,update,delete')) as anon_blocked,
  (select count(*) = 4 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('rsvp_reserve', 'rsvp_ticket', 'rsvp_guests', 'rsvp_checkin')
      and has_function_privilege('service_role', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')) as fns_private,
  public.he_editable_columns() @> array['rsvp_enabled', 'rsvp_capacity', 'rsvp_perk'] as editable,
  not exists (select 1 from public.events where rsvp_enabled) as none_enabled;
