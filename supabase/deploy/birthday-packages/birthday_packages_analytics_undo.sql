-- UNDO of birthday_packages_analytics.sql: the two admin ticket-sales functions exactly as supabase/deploy/ticket-sales/ticket_sales_summary.sql made them.
-- Safe to run twice.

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
