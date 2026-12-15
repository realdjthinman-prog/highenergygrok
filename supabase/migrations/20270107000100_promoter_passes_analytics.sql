-- Promoter passes: the admin Analytics counts. Safe to re-run. UNDO: promoter_passes_analytics_undo.sql.
-- One new admin function (nothing existing is replaced): claims, free passes, paid passes, money and discount per day (Detroit), from the pass ledger.
-- Execute: authenticated + service_role only (the admin check is inside); revoked from public and anon.

create or replace function public.admin_pass_summary(p_days int default 30) returns table (
  day date, claims bigint, comps bigint, paid_passes bigint, paid_cents bigint, discount_cents bigint, scanned bigint
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_days int := greatest(1, least(coalesce(p_days, 30), 365));
  v_from date := (now() at time zone 'America/Detroit')::date - (greatest(1, least(coalesce(p_days, 30), 365)) - 1);
begin
  perform public.he_require_admin();
  return query
  select d.day,
         count(*) filter (where e.kind = 'claimed'),
         count(*) filter (where e.kind = 'claimed' and coalesce(e.cents, 0) = 0),
         count(*) filter (where e.kind = 'paid'),
         coalesce(sum(e.cents) filter (where e.kind = 'paid'), 0)::bigint,
         coalesce(sum(s.discount_cents) filter (where e.kind = 'claimed'), 0)::bigint,
         count(*) filter (where e.kind = 'scanned')
    from (select g::date as day from generate_series(v_from::timestamp, (now() at time zone 'America/Detroit')::date::timestamp, interval '1 day') g) d
    left join public.ticket_pass_events e on (e.created_at at time zone 'America/Detroit')::date = d.day and e.kind in ('claimed', 'paid', 'scanned')
    left join public.ticket_seats s on s.id = e.seat_id
   group by d.day order by d.day;
end $$;
revoke all on function public.admin_pass_summary(int) from public, anon;
grant execute on function public.admin_pass_summary(int) to authenticated, service_role;
