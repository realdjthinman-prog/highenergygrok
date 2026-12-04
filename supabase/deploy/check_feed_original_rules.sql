-- Read-only. One text column. Shows what the feed will list under the ORIGINAL site's rules, and why it was wrong before.
-- Expected (4 Dec 2026): a line like
--   total 370 | hidden 14 | discontinued 1 | not approved 5 | shown by original rules 350 | cards: 5 upcoming + 246 past | upcoming series: Afro Plus Dancehall 2027-01-02 (Sat), Tropical Friday 2026-12-04 (Fri), ... | rows the old feed showed as upcoming: 40
with v as (
  select e.*, (e.event_date at time zone 'UTC')::date as d
  from public.events e
  where coalesce(e.is_hidden, false) = false
    and coalesce(e.is_discontinued, false) = false
    and e.main_page_status::text = 'approved'
    and (e.status is null or e.status = 'active'
         or (e.status in ('cancelled','postponed') and e.status_changed_at >= now() - interval '48 hours'))
), today as (select (timezone('America/Detroit', now()))::date as t),
up as (
  select distinct on (coalesce(recurring_group_id, id::text)) v.* from v, today
  where v.d >= today.t order by coalesce(recurring_group_id, id::text), v.d asc
), pa as (
  select distinct on (coalesce(recurring_group_id, id::text)) v.* from v, today
  where v.d < today.t order by coalesce(recurring_group_id, id::text), v.d desc
)
select format(
  'total %s | hidden %s | discontinued %s | not approved %s | shown by original rules %s | cards: %s upcoming + %s past | upcoming series: %s | rows the old feed showed as upcoming: %s',
  (select count(*) from public.events),
  (select count(*) from public.events where is_hidden is true),
  (select count(*) from public.events where is_discontinued is true),
  (select count(*) from public.events where main_page_status::text <> 'approved'),
  (select count(*) from v),
  (select count(*) from up), (select count(*) from pa),
  (select string_agg(title || ' ' || d || ' (' || to_char(d, 'Dy') || ')', ', ' order by d) from up),
  (select count(*) from public.events e, today where (e.event_date at time zone 'UTC')::date >= today.t and coalesce(e.is_hidden,false) = false)
) as feed_original_rules;
