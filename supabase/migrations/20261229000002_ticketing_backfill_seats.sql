-- Ticketing engine 2/7: one seat per guest for every existing reservation. Safe to re-run (an order that has seats is skipped).
-- Run AFTER 01_seats_schema.sql. Changes no reservation: it only ADDS ticket_seats rows. The order's old token (/ticket/<token>) keeps
-- opening it; its QR keeps scanning until the event ends.
-- Ends with one row: orders, guests (party sizes added up), seats, orders_without_seats (expect 0), seats_mismatch (expect 0).

do $pre$ begin
  if to_regprocedure('public.tkt_mint_legacy(uuid)') is null then raise exception 'run 01_seats_schema.sql first'; end if;
end $pre$;

do $fill$
declare o record; made integer := 0;
begin
  for o in select r.id from public.reservations r
            where r.kind = 'event' and not exists (select 1 from public.ticket_seats s where s.order_id = r.id) order by r.created_at loop
    made := made + public.tkt_mint_legacy(o.id);
  end loop;
  raise notice 'ticketing backfill: % seats made', made;
end $fill$;

select (select count(*) from public.reservations where kind = 'event') as orders,
       (select coalesce(sum(party_size), 0) from public.reservations where kind = 'event') as guests,
       (select count(*) from public.ticket_seats where kind = 'event') as seats,
       (select count(*) from public.reservations r where r.kind = 'event' and not exists (select 1 from public.ticket_seats s where s.order_id = r.id)) as orders_without_seats,
       (select count(*) from public.reservations r where r.kind = 'event'
           and r.party_size <> (select count(*) from public.ticket_seats s where s.order_id = r.id)) as seats_mismatch;
