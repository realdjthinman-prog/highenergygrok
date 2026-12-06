-- READ-ONLY. Other events whose printed date text names more than one date and that have no date list yet: each is a candidate
-- for the same fix (a second date was dropped). Review the list by hand; nothing here changes data.
-- Needs supabase/migrations/20261216000000_multi_date_range.sql (event_dates).
select e.id, e.title, left(e.event_date::text, 10) as first_day, e.end_date, e.start_time, e.raw_date_text
  from public.events e
 where coalesce(e.raw_date_text, '') <> ''
   and e.event_dates is null
   and e.removed_at is null
   and (
     (select count(*) from regexp_matches(e.raw_date_text, '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}', 'gi')) >= 2
     or e.raw_date_text ~ '\d{1,2}/\d{1,2}[^0-9]+\d{1,2}/\d{1,2}'
     or e.raw_date_text ~ '\|'
   )
 order by e.event_date desc nulls last
 limit 200;
