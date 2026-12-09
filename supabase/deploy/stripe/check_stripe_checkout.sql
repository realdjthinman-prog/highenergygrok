-- READ-ONLY. After running stripe_checkout.sql: expect exactly one row
--   status | sell_column | pay_columns | webhook_log | free_path | checkout | outputs | locked
--   ok     | t           | t           | t           | t         | t        | t       | t
--   sell_column  events.sell_tickets exists, default false, and owners cannot set it through edit_event (not in he_editable_columns)
--   pay_columns  reservations.pay_status / hold_until / stripe_session_id / stripe_payment_intent / amount_total / amount_refunded /
--                currency / paid_at / refunded_at exist, with the status check and the one-session-per-reservation index
--   webhook_log  stripe_events exists, RLS on, no policy, anon and signed-in users have no access
--   free_path    still exactly one rsvp_reserve (uuid, text, text, integer, uuid, text), and it goes through rsvp_book, which keeps the sign-in,
--                10-per-event, rate-limit and tier rules and adds "no free booking of a priced tier"
--   checkout     rsvp_checkout_start / _attach / _release, rsvp_pay_lookup, rsvp_stripe_apply, rsvp_set_sell, rsvp_orders exist, service_role only
--   outputs      rsvp_mine / rsvp_ticket / rsvp_guests / rsvp_checkin return pay_status, check-in refuses refunded tickets; service_role only
--   locked       RLS on reservations, no policy, anon and signed-in users have no direct access
with fns as (
  select p.oid, p.proname, pg_get_functiondef(p.oid) def,
         has_function_privilege('service_role', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')
           and not has_function_privilege('authenticated', p.oid, 'execute') as private
    from pg_proc p where p.pronamespace = 'public'::regnamespace
     and p.proname in ('rsvp_reserve', 'rsvp_mine', 'rsvp_ticket', 'rsvp_guests', 'rsvp_checkin', 'rsvp_checkout_start', 'rsvp_checkout_attach',
                       'rsvp_checkout_release', 'rsvp_pay_lookup', 'rsvp_stripe_apply', 'rsvp_set_sell', 'rsvp_orders')
)
select 'ok' as status,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name = 'sell_tickets' and column_default = 'false')
    and not ('sell_tickets' = any (public.he_editable_columns())) as sell_column,
  (select count(*) = 9 from information_schema.columns where table_schema = 'public' and table_name = 'reservations'
     and column_name in ('pay_status', 'hold_until', 'stripe_session_id', 'stripe_payment_intent', 'amount_total', 'amount_refunded', 'currency', 'paid_at', 'refunded_at'))
    and exists (select 1 from pg_constraint where conname = 'reservations_pay_check' and conrelid = 'public.reservations'::regclass)
    and exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'reservations_stripe_session_uniq') as pay_columns,
  (select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.stripe_events')) is true
    and not exists (select 1 from pg_policy where polrelid = to_regclass('public.stripe_events'))
    and not (has_table_privilege('anon', 'public.stripe_events', 'select,insert,update,delete')
             or has_table_privilege('authenticated', 'public.stripe_events', 'select,insert,update,delete')) as webhook_log,
  (select count(*) = 1 from fns where proname = 'rsvp_reserve')
    and exists (select 1 from fns where oid = to_regprocedure('public.rsvp_reserve(uuid,text,text,integer,uuid,text)') and private and def like '%rsvp_book%')
    and exists (select 1 from pg_proc where oid = to_regprocedure('public.rsvp_book(uuid,text,text,integer,uuid,text,boolean)') and prosrc like '%Pay for this ticket%'
                  and prosrc like '%unauthorized: Sign in first%' and prosrc like '%Up to 10 tickets per event%' and prosrc like '%rate_limited:%' and prosrc like '%rsvp_tier_pick%'
                  and not has_function_privilege('anon', oid, 'execute') and not has_function_privilege('authenticated', oid, 'execute')) as free_path,
  (select count(*) = 7 from fns where proname in ('rsvp_checkout_start', 'rsvp_checkout_attach', 'rsvp_checkout_release', 'rsvp_pay_lookup', 'rsvp_stripe_apply', 'rsvp_set_sell', 'rsvp_orders') and private)
    and exists (select 1 from fns where proname = 'rsvp_stripe_apply' and def like '%stripe_events%' and def like '%charge.refunded%') as checkout,
  (select count(*) = 4 from fns where proname in ('rsvp_mine', 'rsvp_ticket', 'rsvp_guests', 'rsvp_checkin') and private and def like '%pay_status%')
    and exists (select 1 from fns where proname = 'rsvp_checkin' and def like '%refunded: %') as outputs,
  (select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.reservations')) is true
    and not exists (select 1 from pg_policy where polrelid = to_regclass('public.reservations'))
    and not (has_table_privilege('anon', 'public.reservations', 'select,insert,update,delete')
             or has_table_privilege('authenticated', 'public.reservations', 'select,insert,update,delete')) as locked;
