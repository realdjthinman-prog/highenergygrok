-- Data fix for ONE event: "Celebrating the life of Monica Brownin Yvette" (the funeral program flyer).
-- Paste in Supabase > SQL Editor > Run, AFTER supabase/migrations/20261216000000_multi_date_range.sql (needs end_date / event_dates).
-- Safe to re-run (it sets fixed values). Nothing else is touched. Undo: fix_monica_funeral_program_undo.sql.
--
-- What was wrong: the analyser stored event_date 2026-12-06 (the viewing's date) with start_time 11:00 (the service's time).
-- The program prints:   Sunday, December 6th, 4PM-7PM          Viewing   Kemp Funeral Home
--                       Monday, December 7th: 10AM Family Hour | 11AM Service   El Bethel Baptist Church
-- Now the event runs Sun Dec 6 .. Mon Dec 7. event_date / start_time / end_time / starts_at / ends_at are the EARLIEST date's own
-- (the Viewing, 4-7 PM Detroit); event_dates lists every printed part with its own time and the label exactly as printed.

update public.events set
  event_date  = '2026-12-06 00:00:00+00',                    -- calendar date, stored as UTC midnight like every other event
  end_date    = '2026-12-07',
  event_dates = '[{"date":"2026-12-06","start_time":"16:00","end_time":"19:00","label":"Viewing"},
                  {"date":"2026-12-07","start_time":"10:00","end_time":null,"label":"Family Hour"},
                  {"date":"2026-12-07","start_time":"11:00","end_time":null,"label":"Service"}]'::jsonb,
  start_time  = '16:00',
  end_time    = '19:00',
  starts_at   = '2026-12-06 16:00 America/Detroit'::timestamptz,
  ends_at     = '2026-12-06 19:00 America/Detroit'::timestamptz,
  event_tz    = 'America/Detroit'
where id = 'f4e93137-b94e-4dce-9671-809d4bc0b74e';

-- Expected: 1 row | 2026-12-06 | 2026-12-07 | 16:00 | 19:00 | 3 dates | 2026-12-06T21:00:00Z
select id, left(event_date::text, 10) as first_day, end_date, start_time, end_time,
       jsonb_array_length(event_dates) as dates, to_char(starts_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as starts_at_utc
  from public.events where id = 'f4e93137-b94e-4dce-9671-809d4bc0b74e';
