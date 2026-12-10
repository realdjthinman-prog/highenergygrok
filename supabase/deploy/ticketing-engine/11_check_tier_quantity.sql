-- Ticketing engine 11 check: one row. Expect: status ok, t in every true/false column, 0 in over_quantity_tiers. Run after 11_tier_quantity.sql.
--   helpers          tkt_qty_value, tkt_tier_limit, tkt_seat_holds, tkt_tier_taken, tkt_tier_sold_out_msg, tkt_tier_stock exist
--   seat_trigger     tkt_seats_tier_quantity is on public.ticket_seats, enabled, BEFORE INSERT, for each row
--   book_checks      tkt_book raises tier_sold_out; quote_sold_out: tkt_quote returns sold_out per tier
--   service_only     no tkt_* function is executable by anon or authenticated
--   column_private   events.ticket_tier_quantities exists and anon / authenticated can't read it
--   over_quantity_tiers  tiers whose seats taking a spot are more than their quantity (expect 0; 11 never removes a seat)
with t as (
  select
    to_regprocedure('public.tkt_qty_value(jsonb)') is not null and to_regprocedure('public.tkt_tier_limit(jsonb,jsonb,text)') is not null
      and to_regprocedure('public.tkt_seat_holds(text,timestamptz,boolean)') is not null and to_regprocedure('public.tkt_tier_taken(uuid,text)') is not null
      and to_regprocedure('public.tkt_tier_sold_out_msg(text,boolean)') is not null and to_regprocedure('public.tkt_tier_stock(uuid)') is not null as helpers,
    exists (select 1 from pg_trigger g where g.tgrelid = 'public.ticket_seats'::regclass and g.tgname = 'tkt_seats_tier_quantity' and g.tgenabled <> 'D'
              and (g.tgtype & 2) = 2 and (g.tgtype & 4) = 4 and (g.tgtype & 1) = 1) as seat_trigger,
    (select prosrc ~ 'tier_sold_out' from pg_proc where oid = 'public.tkt_book(uuid,uuid,text,jsonb,text,text,text,boolean)'::regprocedure) as book_checks,
    (select prosrc ~ '''sold_out''' from pg_proc where oid = 'public.tkt_quote(uuid)'::regprocedure) as quote_sold_out,
    not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'tkt\_%'
                  and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))) as service_only,
    exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name = 'ticket_tier_quantities')
      and not has_column_privilege('anon', 'public.events', 'ticket_tier_quantities', 'select')
      and not has_column_privilege('authenticated', 'public.events', 'ticket_tier_quantities', 'select') as column_private,
    (select count(*) from public.events e, jsonb_array_elements(public.tkt_tier_stock(e.id)) x
      where e.ticket_pricing_tiers is not null and (x->>'quantity') is not null and (x->>'taken')::integer > (x->>'quantity')::integer) as over_quantity_tiers
)
select case when helpers and seat_trigger and book_checks and quote_sold_out and service_only and column_private then 'ok' else 'CHECK' end as status, t.* from t;
