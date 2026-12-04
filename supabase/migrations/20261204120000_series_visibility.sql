-- Series collapse + visibility for the Events page (branch fix/series-collapse-visibility).
-- Idempotent: safe to run more than once. Adds columns, a time parser and the read-only view public.events_feed.
-- It changes no existing rows (the data backfill is supabase/backfill/20261204_series_visibility_backfill.sql).
--
-- Series key: recurring_group_id (a uuid stored as text, the same column the legacy import uses). Rows that share it are
-- one series; a row without it is its own series. Every occurrence stays its own row with its own flyer and details;
-- events_feed only picks which occurrence represents the series on the timeline.

-- 1. Columns (most already exist from the legacy-columns migration; these are no-ops then).
alter table public.events
  add column if not exists is_hidden                 boolean not null default false,
  add column if not exists is_discontinued           boolean not null default false,
  add column if not exists is_recurring              boolean not null default false,
  add column if not exists recurring_group_id        text,
  add column if not exists parent_legacy_id          text,
  add column if not exists recurring_frequency       text,
  add column if not exists recurring_day_of_week     integer,
  add column if not exists recurring_monthly_ordinal integer,
  add column if not exists recurrence_end_date       date,
  add column if not exists event_tz                  text,
  add column if not exists starts_at                 timestamptz,
  add column if not exists ends_at                   timestamptz,
  add column if not exists main_page_status          text,         -- 'approved' | 'requested' | 'denied' | 'private'; NULL = approved (new uploads)
  add column if not exists status_changed_at         timestamptz;  -- when status last changed (postponed/cancelled stay visible 48h)

comment on column public.events.recurring_group_id is 'Series key (uuid as text). Occurrences sharing it are one series on the Events page; NULL = standalone event.';
comment on column public.events.main_page_status is 'Main-page approval. NULL counts as approved. Only approved rows appear in events_feed.';

create index if not exists events_recurring_group_idx on public.events (recurring_group_id) where recurring_group_id is not null;
create index if not exists events_event_date_idx on public.events (event_date);

-- 2. Lenient wall-clock parser for start_time / end_time text ('22:00', '9:00 PM', '10pm', 'noon'); NULL when unparseable ('TBD').
create or replace function public.he_parse_time(t text) returns time
language plpgsql immutable as $$
declare m text[]; h int; mi int;
begin
  if t is null then return null; end if;
  t := lower(btrim(t));
  if t = 'noon' then return time '12:00'; end if;
  if t = 'midnight' then return time '00:00'; end if;
  m := regexp_match(t, '^(\d{1,2})(?:[:.](\d{2}))?(?::\d{2})?\s*([ap])?\.?\s*m?\.?$');
  if m is null then return null; end if;
  h := m[1]::int; mi := coalesce(m[2], '0')::int;
  if mi > 59 then return null; end if;
  if m[3] is not null then
    if h < 1 or h > 12 then return null; end if;
    if m[3] = 'a' then h := case when h = 12 then 0 else h end;
    else h := case when h = 12 then 12 else h + 12 end; end if;
  else
    if m[2] is null then return null; end if;  -- a bare number like '9' is ambiguous
    if h = 24 and mi = 0 then h := 0; end if;
    if h > 23 then return null; end if;
  end if;
  return make_time(h, mi, 0);
end $$;

-- 3. events_feed: visible events, one row per series.
--    Visibility (same rules as the original site): not hidden, not discontinued, main_page_status approved (NULL = approved),
--    status active/NULL, or postponed/cancelled changed within the last 48 hours.
--    Representative: the first occurrence that has not ended yet (ends_at; else start + end_time / start + 5h; else end of its
--    calendar day, all in the venue zone, default America/Detroit), else the most recent past occurrence.
--    Extra columns: series_key, event_day, ends_estimate, is_upcoming, series_count, series_upcoming_count, series_first_date,
--    series_last_date, prev/next occurrence (relative to the representative), occurrence_index (1-based).
do $$
declare dtype text; day_expr text;
begin
  select format_type(a.atttypid, a.atttypmod) into dtype
    from pg_attribute a where a.attrelid = 'public.events'::regclass and a.attname = 'event_date' and not a.attisdropped;
  day_expr := case
    when dtype = 'date' then 'e.event_date'
    when dtype like 'timestamp with time zone%' then '(e.event_date at time zone ''UTC'')::date'   -- stored as a UTC calendar date
    when dtype like 'timestamp%' then 'e.event_date::date'
    else 'left(e.event_date::text, 10)::date' end;

  execute 'drop view if exists public.events_feed';
  execute format($v$
    create view public.events_feed with (security_invoker = true) as
    with tz as (select name from pg_timezone_names),
    vis as (
      select e.*,
             coalesce(nullif(btrim(e.recurring_group_id::text), ''), e.id::text) as series_key,
             %1$s as event_day,
             coalesce(tz.name, 'America/Detroit') as zone,
             public.he_parse_time(e.start_time::text) as st,
             public.he_parse_time(e.end_time::text)   as et
        from public.events e
        left join tz on tz.name = e.event_tz
       where coalesce(e.is_hidden, false) = false
         and coalesce(e.is_discontinued, false) = false
         and coalesce(e.main_page_status, 'approved') = 'approved'
         and (e.status is null or e.status::text = 'active'
              or (e.status::text in ('postponed', 'cancelled') and e.status_changed_at > now() - interval '48 hours'))
    ),
    timed as (
      select v.*,
             case
               when v.ends_at is not null then v.ends_at
               when v.starts_at is not null then v.starts_at + interval '5 hours'
               when v.st is not null then ((v.event_day + v.st) at time zone v.zone)
                    + case when v.et is null then interval '5 hours'
                           when v.et <= v.st then (v.et - v.st) + interval '24 hours'
                           else v.et - v.st end
               else ((v.event_day + 1)::timestamp at time zone v.zone)
             end as ends_estimate
        from vis v
    ),
    flagged as (
      select t.*, (t.ends_estimate > now()) as is_upcoming,
             row_number() over w as occurrence_index,
             count(*) over (partition by t.series_key) as series_count,
             count(*) filter (where t.ends_estimate > now()) over (partition by t.series_key) as series_upcoming_count,
             min(t.event_day) over (partition by t.series_key) as series_first_date,
             max(t.event_day) over (partition by t.series_key) as series_last_date,
             lag(t.id)        over w as prev_occurrence_id,
             lag(t.event_day) over w as prev_occurrence_date,
             lead(t.id)        over w as next_occurrence_id,
             lead(t.event_day) over w as next_occurrence_date
        from timed t
      window w as (partition by t.series_key order by t.event_day, t.st nulls last, t.id)
    )
    select distinct on (f.series_key)
           f.*
      from flagged f
     order by f.series_key,
              f.is_upcoming desc,
              case when f.is_upcoming then f.event_day end asc,
              f.event_day desc,
              f.st nulls last, f.id
  $v$, day_expr);
end $$;

-- helper columns zone/st/et are internal; keep them (harmless) but document the public ones above.
comment on view public.events_feed is 'One visible row per series (recurring_group_id, else id). Display only: occurrences stay separate rows in public.events.';
grant select on public.events_feed to anon, authenticated;
