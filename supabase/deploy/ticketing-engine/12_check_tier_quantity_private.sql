-- Ticketing engine 12 check: one row. Expect: status ok, t in trigger_fn, trigger_on, column_private, and 0 in quantities_in_public_json.
-- Run after 12_tier_quantity_private.sql.
--   trigger_fn                 public.he_events_tier_quantity_private() exists
--   trigger_on                 its trigger is on public.events, enabled, BEFORE INSERT OR UPDATE (of ticket_pricing_tiers), for each row
--   column_private             anon and authenticated can't read events.ticket_tier_quantities
--   quantities_in_public_json  tiers in the public column that still carry a quantity (expect 0)
--   events_with_quantities     events with at least one tier quantity (information only)
with t as (
  select
    to_regprocedure('public.he_events_tier_quantity_private()') is not null as trigger_fn,
    exists (select 1 from pg_trigger g where g.tgrelid = 'public.events'::regclass and g.tgname = 'he_events_tier_quantity_private' and g.tgenabled <> 'D'
              and (g.tgtype & 2) = 2 and (g.tgtype & 4) = 4 and (g.tgtype & 16) = 16 and (g.tgtype & 1) = 1) as trigger_on,
    not has_column_privilege('anon', 'public.events', 'ticket_tier_quantities', 'select')
      and not has_column_privilege('authenticated', 'public.events', 'ticket_tier_quantities', 'select') as column_private,
    (select count(*) from public.events e, jsonb_array_elements(case when jsonb_typeof(e.ticket_pricing_tiers) = 'array' then e.ticket_pricing_tiers else '[]'::jsonb end) x
      where jsonb_typeof(x) = 'object' and x ? 'quantity') as quantities_in_public_json,
    (select count(*) from public.events where ticket_tier_quantities is not null) as events_with_quantities
)
select case when trigger_fn and trigger_on and column_private and quantities_in_public_json = 0 then 'ok' else 'CHECK' end as status, t.* from t;
