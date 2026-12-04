-- Read-only checks after the series/visibility migration + backfill. Expected on the 370 imported events:
-- with_group 126 | series 259 | not_visible 20 | feed_rows 246 (before any new uploads).
select
  (select count(*) from public.events where nullif(recurring_group_id::text, '') is not null)                    as with_group,
  (select count(distinct coalesce(nullif(recurring_group_id::text, ''), id::text)) from public.events)            as series,
  (select count(*) from public.events where is_hidden or is_discontinued
                                         or coalesce(main_page_status, 'approved') <> 'approved')                as not_visible,
  (select count(*) from public.events_feed)                                                                       as feed_rows,
  (select count(*) from public.events_feed where is_upcoming)                                                     as feed_upcoming,
  (select count(*) from public.events_feed where not is_upcoming)                                                 as feed_past;
