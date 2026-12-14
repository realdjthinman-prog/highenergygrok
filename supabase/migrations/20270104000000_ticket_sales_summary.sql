-- Paid tickets and revenue for the admin Analytics page (/admin/analytics). REPO ONLY: not applied. Idempotent: safe to re-run.
-- Undo: supabase/deploy/ticket-sales/ticket_sales_undo.sql. Check: supabase/deploy/ticket-sales/check_ticket_sales.sql.
--
-- Read-only, admin-only (public.he_require_admin(), the same check admin_action_summary uses). SECURITY DEFINER, search_path pinned.
-- Reads the ticketing tables public.ticket_seats (one row per ticket) and public.reservations (one row per order). Creates no table.
--
--   admin_ticket_sales_summary(p_days)            one row per Detroit-time day over the last p_days days (the page passes 2 x the range: current + previous period,
--                                                  so the page computes the change the same way it does for the action counts):
--       day, paid_orders, paid_tickets, gross_cents, refunded_tickets, refunded_cents
--     A paid ticket = a seat that was paid for money: paid_cents > 0 and paid_at set (paid_via 'stripe' or 'in_person'), including seats
--     that were refunded later (a sale happened). Zero-amount seats (free, comp, reserved, legacy) never count. There is no separate
--     "test order" marker in the schema (Stripe is live), so none is filtered. Days with no sales are returned as zeros.
--     paid_orders = distinct orders (ticket_seats.order_id) with such a seat, on the day of its first paid seat.
--     Refunds are counted on the day of refunded_at (fully or partly refunded seats: refunded_cents > 0); refunded_tickets counts
--     seats that ended fully refunded (status 'refunded').
--   admin_ticket_sales_top_events(p_days, p_limit) events with the most paid tickets in the last p_days days:
--       event_id, title, event_date, paid_tickets, paid_orders, gross_cents, refunded_cents
-- Grants: execute for authenticated + service_role only (the admin check is inside); revoked from public and anon.
-- Both clamp p_days to 1..365 (the page asks for up to 2 x 90 = 180).

create or replace function public.admin_ticket_sales_summary(p_days int default 30) returns table (
  day date, paid_orders bigint, paid_tickets bigint, gross_cents bigint, refunded_tickets bigint, refunded_cents bigint
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_days int := greatest(1, least(coalesce(p_days, 30), 365));
  v_today date := (now() at time zone 'America/Detroit')::date;
  v_from date := (now() at time zone 'America/Detroit')::date - (greatest(1, least(coalesce(p_days, 30), 365)) - 1);
begin
  perform public.he_require_admin();
  return query
  with sold as (
    select s.id, s.order_id, s.paid_cents, (s.paid_at at time zone 'America/Detroit')::date as d
      from public.ticket_seats s
     where s.paid_cents > 0 and s.paid_at is not null and s.status in ('paid', 'refunded')
  ),
  orders_first as (
    select sold.order_id, min(sold.d) as d from sold group by sold.order_id
  ),
  refunds as (
    select s.id, s.status, s.refunded_cents, (s.refunded_at at time zone 'America/Detroit')::date as d
      from public.ticket_seats s
     where s.refunded_cents > 0 and s.refunded_at is not null
  )
  select g.d::date,
         (select count(*) from orders_first o where o.d = g.d::date),
         (select count(*) from sold x where x.d = g.d::date),
         (select coalesce(sum(x.paid_cents), 0) from sold x where x.d = g.d::date)::bigint,
         (select count(*) from refunds f where f.d = g.d::date and f.status = 'refunded'),
         (select coalesce(sum(f.refunded_cents), 0) from refunds f where f.d = g.d::date)::bigint
    from generate_series(v_from::timestamp, v_today::timestamp, interval '1 day') g(d)
   order by 1;
end $$;
revoke all on function public.admin_ticket_sales_summary(int) from public, anon;
grant execute on function public.admin_ticket_sales_summary(int) to authenticated, service_role;

create or replace function public.admin_ticket_sales_top_events(p_days int default 30, p_limit int default 10) returns table (
  event_id uuid, title text, event_date timestamptz, paid_tickets bigint, paid_orders bigint, gross_cents bigint, refunded_cents bigint
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_days int := greatest(1, least(coalesce(p_days, 30), 365));
  v_from date := (now() at time zone 'America/Detroit')::date - (greatest(1, least(coalesce(p_days, 30), 365)) - 1);
begin
  perform public.he_require_admin();
  return query
    select s.event_id, e.title, e.event_date,
           count(*)::bigint, count(distinct s.order_id)::bigint,
           coalesce(sum(s.paid_cents), 0)::bigint, coalesce(sum(s.refunded_cents), 0)::bigint
      from public.ticket_seats s join public.events e on e.id = s.event_id
     where s.kind = 'event' and s.paid_cents > 0 and s.paid_at is not null and s.status in ('paid', 'refunded')
       and (s.paid_at at time zone 'America/Detroit')::date >= v_from
     group by s.event_id, e.title, e.event_date
     order by 4 desc, 6 desc
     limit greatest(1, least(coalesce(p_limit, 10), 100));
end $$;
revoke all on function public.admin_ticket_sales_top_events(int, int) from public, anon;
grant execute on function public.admin_ticket_sales_top_events(int, int) to authenticated, service_role;
