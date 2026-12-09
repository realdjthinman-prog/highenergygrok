-- READ-ONLY. After running ticket_tiers.sql: expect exactly one row
--   status | tier_columns | many_per_account | one_reserve | caps | tier_outputs | locked
--   ok     | t            | t                | t           | t    | t            | t
--   tier_columns      reservations.tier_id / tier_name / tier_price / tier_notes exist, with the length / price check
--   many_per_account  the one-per-account and one-per-email unique indexes are gone (several tickets per account are allowed)
--   one_reserve       exactly one rsvp_reserve: (uuid, text, text, integer, uuid, text), signed-in only, service_role only
--   caps              it holds the 10-per-event cap, the 5-per-minute rate limit and the tier snapshot
--   tier_outputs      rsvp_mine / rsvp_ticket / rsvp_guests / rsvp_checkin return the tier, rsvp_tier_pick exists; all service_role only
--   locked            RLS on reservations, no policy, anon and signed-in users have no direct access
with fns as (
  select p.oid, p.proname, pg_get_functiondef(p.oid) def,
         has_function_privilege('service_role', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')
           and not has_function_privilege('authenticated', p.oid, 'execute') as private
    from pg_proc p where p.pronamespace = 'public'::regnamespace
     and p.proname in ('rsvp_reserve', 'rsvp_mine', 'rsvp_ticket', 'rsvp_guests', 'rsvp_checkin', 'rsvp_tier_pick')
)
select 'ok' as status,
  (select count(*) = 4 from information_schema.columns where table_schema = 'public' and table_name = 'reservations'
     and column_name in ('tier_id', 'tier_name', 'tier_price', 'tier_notes'))
    and exists (select 1 from pg_constraint where conname = 'reservations_tier_check' and conrelid = 'public.reservations'::regclass) as tier_columns,
  not exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'reservations'
                and indexname in ('reservations_event_user_uniq', 'reservations_event_email_uniq')) as many_per_account,
  (select count(*) = 1 from fns where proname = 'rsvp_reserve')
    and exists (select 1 from fns where oid = to_regprocedure('public.rsvp_reserve(uuid,text,text,integer,uuid,text)') and private
                  and def like '%unauthorized: Sign in first%') as one_reserve,
  exists (select 1 from fns where proname = 'rsvp_reserve' and def like '%Up to 10 tickets per event%' and def like '%rate_limited:%'
            and def like '%rsvp_tier_pick%' and def like '%tier_notes%') as caps,
  (select count(*) = 5 from fns where proname in ('rsvp_mine', 'rsvp_ticket', 'rsvp_guests', 'rsvp_checkin', 'rsvp_tier_pick') and private
     and (proname = 'rsvp_tier_pick' or def like '%tier_name%')) as tier_outputs,
  (select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.reservations')) is true
    and not exists (select 1 from pg_policy where polrelid = to_regclass('public.reservations'))
    and not (has_table_privilege('anon', 'public.reservations', 'select,insert,update,delete')
             or has_table_privilege('authenticated', 'public.reservations', 'select,insert,update,delete')) as locked;
