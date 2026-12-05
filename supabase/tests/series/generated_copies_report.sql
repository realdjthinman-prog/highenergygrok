-- Generated-copy report on a database loaded with eval_load_legacy.sql. Read-only.
\pset pager off
\echo 'per series: dates, suspected copies (certain/likely), future-dated copies (after today), real dates, status'
select left(coalesce(o.name, '(junk title)'), 28) as series, left(o.series_id, 8) as id, o.occurrences as dates,
       o.generated_copies as copies, o.generated_future as copies_future, o.real_occurrences as real, o.hidden_occurrences as hidden,
       o.last_real_date, o.status
  from public.series_overview o order by o.occurrences desc;
\echo 'confidence x future:'
select confidence, count(*) total, count(*) filter (where is_future) future, count(*) filter (where is_hidden) already_hidden
  from public.series_generated_copies group by 1 order by 1;
\echo 'future copies per series by month of event (certain + likely):'
select left(coalesce(es.name, g.title), 24) as series, left(g.series_id, 8) as id, count(*) as future_copies, min(g.event_day) as first_future, max(g.event_day) as last_future,
       count(*) filter (where 'batch_future' = any(g.signals)) as batch_created
  from public.series_generated_copies g left join public.event_series es on es.id = g.series_id
 where g.is_future and g.confidence in ('certain', 'likely') group by 1, 2 order by 3 desc;
\echo 'copies that are NOT in any series (grouped by identical flyer only):'
select confidence, count(*) from public.series_generated_copies where series_id is null group by 1;
\echo 'rows flagged review (flyer reused, nothing else) - not touched by the cleanup:'
select left(title, 34) title, event_day, signals from public.series_generated_copies where confidence = 'review' order by event_day limit 20;
\echo 'real (unflagged) dates inside the series that have copies:'
select left(coalesce(o.name, '(junk)'), 28) series, o.real_occurrences real, o.last_real_date, o.next_real_date
  from public.series_overview o where o.generated_copies > 0 order by o.generated_copies desc;
