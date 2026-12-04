-- Read-only. One text column. Confirms why the Vercel feed can look almost empty:
-- the app opened on "now" and only fetched 60 past events, while most of the catalog is older.
-- Hidden events are counted but not listed (14 should stay hidden).
-- Expected (as of 4 Dec 2026): a line like
--   total 370, hidden 14 (left hidden), visible 356. 40 on or after 2026-12-03 (the feed's upcoming window), 316 earlier. upcoming unique titles: 5. visible events the current feed never fetches (past window is 60): 256. new (no legacy_id): 0. starts_at filled: 0, event_tz filled: 0, missing event_date: 0
select format(
  'total %s, hidden %s (left hidden), visible %s. %s on or after %s (the feed''s upcoming window), %s earlier. upcoming unique titles: %s. visible events the current feed never fetches (past window is 60): %s. new (no legacy_id): %s. starts_at filled: %s, event_tz filled: %s, missing event_date: %s',
  (select count(*) from public.events),
  (select count(*) from public.events where is_hidden is true),
  (select count(*) from public.events where is_hidden is not true),
  (select count(*) from public.events where is_hidden is not true and event_date is not null and event_date::date >= ((timezone('America/Detroit', now()))::date - 1)),
  ((timezone('America/Detroit', now()))::date - 1),
  (select count(*) from public.events where is_hidden is not true and event_date is not null and event_date::date <  ((timezone('America/Detroit', now()))::date - 1)),
  (select count(distinct title) from public.events where is_hidden is not true and event_date is not null and event_date::date >= ((timezone('America/Detroit', now()))::date - 1)),
  greatest(0, (select count(*) from public.events where is_hidden is not true and event_date is not null and event_date::date < ((timezone('America/Detroit', now()))::date - 1)) - 60),
  (select count(*) from public.events where legacy_id is null),
  (select count(*) from public.events where starts_at is not null),
  (select count(*) from public.events where event_tz is not null),
  (select count(*) from public.events where event_date is null)
) as feed_visibility;
