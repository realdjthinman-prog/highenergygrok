-- Read-only profile of the staged legacy events / flyers / media (run after the 00 + staging parts; no other design needed).
-- ═════════════ events & flyers (real backup shape) ═════════════
\echo '\n== events: totals =='
select count(*) as events,
       count(*) filter (where lower(legacy.pick(data,array['is_hidden'])) in ('t','true')) as hidden,
       count(*) filter (where lower(legacy.pick(data,array['is_recurring'])) in ('t','true')) as recurring,
       count(*) filter (where coalesce(legacy.pick(data,array['start_time']),'') = '') as no_start_time,
       count(*) filter (where coalesce(legacy.pick(data,array['start_time']),'') <> '' and legacy.parse_time(legacy.pick(data,array['start_time'])) is null) as unparseable_start_time,
       min(legacy.to_ts(legacy.pick(data,array['date']))) as first_event, max(legacy.to_ts(legacy.pick(data,array['date']))) as last_event
  from legacy.raw where tbl = 'events';

\echo '\n== flyer URL patterns (events.flyer_url) =='
select case when f is null or f = '' then '(empty)'
            when f like 'gs://%' then 'gs://'
            when f like '/storage/flyers/%' then '/storage/flyers/<file>   (old site, public)'
            when f like '/objects/%' then '/objects/uploads/<id>   (old site, private object)'
            when f ~* '^https?://[^/]*(replit\.dev|repl\.co|replit\.app)' then 'dead dev host'
            when f ~* '^https?://highenergy\.app/' then 'old site absolute URL (highenergy.app/...)'
            when f ~* 'storage\.googleapis\.com' then 'direct GCS https'
            when f ~* '^https?://' then 'other https'
            else 'other' end as pattern,
       count(*) as n, count(*) filter (where 'signed_url' = any(legacy.flyer_url_flags(f))) as signed_expiring
  from (select legacy.pick(data,array['flyer_url']) f from legacy.raw where tbl = 'events') x group by 1 order by 2 desc;

\echo '\n== flyer URLs shared by several events =='
select count(*) as flyer_urls_used_by_more_than_one_event from (
  select legacy.pick(data,array['flyer_url']) f from legacy.raw where tbl = 'events' group by 1 having count(*) > 1 and legacy.pick(data,array['flyer_url']) <> '') s;

\echo '\n== event_media =='
select legacy.pick(data,array['media_type']) as type, legacy.pick(data,array['status']) as status, count(*) as n,
       count(*) filter (where legacy.pick(data,array['event_id']) not in (select legacy.pick(data,array['id']) from legacy.raw where tbl='events')) as orphan_rows
  from legacy.raw where tbl = 'event_media' group by 1,2 order by 3 desc;
