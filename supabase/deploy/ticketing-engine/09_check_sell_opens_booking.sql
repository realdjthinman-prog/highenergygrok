-- Ticketing engine 9 check: one row. Expect: status ok, and t in trigger_fn, trigger_on, trigger_before. Run after 09_sell_opens_booking.sql.
--   trigger_fn      public.he_events_sell_opens_booking() exists
--   trigger_on      the trigger he_events_sell_opens_booking is on public.events and enabled
--   trigger_before  it runs BEFORE INSERT OR UPDATE, for each row
--   inconsistent_events  events with sell_tickets = true and rsvp_enabled = false (expect 0; 09 does not rewrite them)
with t as (
  select
    to_regprocedure('public.he_events_sell_opens_booking()') is not null as trigger_fn,
    exists (select 1 from pg_trigger g where g.tgrelid = 'public.events'::regclass and g.tgname = 'he_events_sell_opens_booking' and g.tgenabled <> 'D') as trigger_on,
    exists (select 1 from pg_trigger g where g.tgrelid = 'public.events'::regclass and g.tgname = 'he_events_sell_opens_booking'
              and (g.tgtype & 2) = 2 and (g.tgtype & 4) = 4 and (g.tgtype & 16) = 16 and (g.tgtype & 1) = 1) as trigger_before,
    (select count(*) from public.events where sell_tickets is true and rsvp_enabled is not true) as inconsistent_events
)
select case when trigger_fn and trigger_on and trigger_before then 'ok' else 'CHECK' end as status, t.* from t;
