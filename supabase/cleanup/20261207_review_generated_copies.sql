-- STEP 1 (read-only): review the rows that look like script-generated copies. Changes nothing.
-- Needs the series migration (20261206010000_series_auto_detect.sql). Run in the Supabase SQL editor.

-- A. one line per series: how many dates, how many look generated, how many of those are in the future
select coalesce(o.name, '(untitled / junk title)') as series, o.series_id, o.occurrences as dates,
       o.generated_copies as suspected_copies, o.generated_future as future_copies, o.real_occurrences as real_dates,
       o.last_real_date, o.status
  from public.series_overview o
 where o.generated_copies > 0
 order by o.generated_future desc, o.generated_copies desc;

-- B. confidence breakdown (only certain + likely are ever hidden by STEP 2; "review" is never touched)
select confidence, count(*) as rows, count(*) filter (where is_future) as future_rows, count(*) filter (where is_hidden) as already_hidden
  from public.series_generated_copies group by confidence order by confidence;

-- C. every row the cleanup would hide with its default settings (future-dated, certain/likely, not hidden yet)
select g.series_id, coalesce(es.name, g.title) as series, g.event_day, g.title, g.confidence, g.signals,
       g.created_at::date as created_on, g.lead_days as created_days_ahead, g.event_id
  from public.series_generated_copies g
  left join public.event_series es on es.id = g.series_id
 where g.is_future and g.confidence in ('certain', 'likely') and not g.is_hidden
 order by g.series_id, g.event_day;

-- D. rows flagged "review" (e.g. a flyer reused with nothing else). Never hidden by the cleanup; look at them yourself.
select event_id, series_id, title, event_day, signals from public.series_generated_copies where confidence = 'review' order by event_day;

-- E. past-dated suspected copies (kept visible by default; the hide script has an optional block for these)
select g.series_id, count(*) as past_copies, min(g.event_day) as first, max(g.event_day) as last
  from public.series_generated_copies g
 where not g.is_future and g.confidence in ('certain', 'likely') and not g.is_hidden group by g.series_id order by past_copies desc;
