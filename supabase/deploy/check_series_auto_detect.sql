-- Verify 20261207100000_series_auto_detect.sql. Changes nothing. Run in the SQL editor after that migration.
-- Expected: one row, result = 'ok', and the other columns as commented below.
select
  case
    when to_regclass('public.event_series') is null then 'FAIL: event_series table missing'
    when to_regprocedure('public.match_event_series_fields(text,date,text,uuid,text,text,text[],uuid,int)') is null then 'FAIL: matcher missing'
    when to_regprocedure('public.end_series(text,date,text)') is null then 'FAIL: end_series missing'
    when to_regprocedure('public.reopen_series(text)') is null then 'FAIL: reopen_series missing'
    when to_regclass('public.series_overview') is null then 'FAIL: series_overview missing'
    when not exists (select 1 from pg_trigger where tgname = 'events_series_auto' and tgenabled <> 'D') then 'FAIL: events_series_auto trigger missing'
    when position('current_setting(''he.series_auto''' in pg_get_functiondef('public.he_series_after_insert()'::regprocedure)) = 0
      then 'FAIL: trigger does not read he.series_auto'
    when to_regprocedure('public.publish_event(jsonb,jsonb,jsonb,jsonb)') is not null
     and pg_get_functiondef('public.publish_event(jsonb,jsonb,jsonb,jsonb)'::regprocedure) not like '%he.series_auto%'
      then 'FAIL: publish_event is not wrapped (re-run 20261207100000_series_auto_detect.sql after 20261206)'
    else 'ok'
  end as result,
  (select to_regprocedure('public.publish_event(jsonb,jsonb,jsonb,jsonb)') is not null
     and pg_get_functiondef('public.publish_event(jsonb,jsonb,jsonb,jsonb)'::regprocedure) like '%he.series_auto%') as publish_event_armed,  -- expect true on the live project
  (select count(*) = 0 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in ('events_feed') and p.prokind = 'f') as no_events_feed_function, -- expect true; the feed lives in the app (PR #11)
  (select count(*) filter (where recurring_group_id is not null) from public.events) as events_already_in_a_series,
  (select count(*) from public.event_series) as umbrella_rows;
