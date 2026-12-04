-- Behaviour checks for the series matcher on a tiny synthetic data set. Run on a scratch database after
-- eval_schema.sql + the series migration (scripts/series-eval.mjs does this). Raises on the first failure.
truncate public.event_people, public.events, public.people, public.venues cascade;
insert into public.venues values ('00000000-0000-0000-0000-00000000000a', 'Brooksey''s Bar & Grill', '1 Main St'),
                                 ('00000000-0000-0000-0000-00000000000b', 'The Office Ultra Lounge', '20143 Livernois');
create or replace function pg_temp.ev(t text, d date, v char, st text default '22:00', prom text default null, junk_ok boolean default true)
returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.events (title, event_date, venue_id, venue, start_time, promoter)
  values (t, d::timestamp at time zone 'UTC', ('00000000-0000-0000-0000-00000000000' || v)::uuid,
          case v when 'a' then 'Brooksey''s Bar & Grill' else 'The Office Ultra Lounge' end, st, prom) returning id into i;
  set constraints all immediate; set constraints all deferred;
  return i;
end $$;
create or replace function pg_temp.check(ok boolean, msg text) returns void language plpgsql as $$
begin if not coalesce(ok, false) then raise exception 'FAIL: %', msg; end if; raise notice 'ok: %', msg; end $$;

do $$
declare a uuid; b uuid; c uuid; d uuid; x uuid; y uuid; z uuid; j1 uuid; j2 uuid; j3 uuid; g text; r record;
begin
  a := pg_temp.ev('Tropical Friday', '2026-07-03', 'a');
  perform pg_temp.check((select recurring_group_id from events where id = a) is null, 'first occurrence stays standalone');
  b := pg_temp.ev('TROPICAL FRIDAY!! 🌴', '2026-07-10', 'a');
  g := (select recurring_group_id from events where id = b);
  perform pg_temp.check(g is not null and g = (select recurring_group_id from events where id = a), 'second weekly occurrence creates a series with the first');
  perform pg_temp.check((select series_match_method from events where id = b) = 'auto', 'method auto');
  c := pg_temp.ev('Tropical Friday', '2026-07-17', 'a');
  perform pg_temp.check((select recurring_group_id from events where id = c) = g, 'third joins the existing series');
  perform pg_temp.check((select bool_and(recurring_frequency = 'weekly' and recurring_day_of_week = 5 and is_recurring) from events where recurring_group_id = g), 'frequency weekly, Friday, stored on every row');
  perform pg_temp.check((select count(*) from events where recurring_group_id = g) = 3 and (select count(distinct id) from events where recurring_group_id = g) = 3, 'each occurrence keeps its own row');

  -- different event at the same venue: no link
  x := pg_temp.ev('Salsa Night', '2026-07-24', 'a');
  perform pg_temp.check((select recurring_group_id from events where id = x) is null, 'different name at the same venue is not linked');
  -- same name at another venue: suggestion only
  y := pg_temp.ev('Tropical Friday', '2026-07-24', 'b');
  perform pg_temp.check((select recurring_group_id from events where id = y) is null, 'same name at another venue is not auto-linked');
  -- same night, same name: duplicate flag, not linked
  z := pg_temp.ev('Tropical Friday', '2026-07-17', 'a');
  perform pg_temp.check((select recurring_group_id from events where id = z) is null and (select series_match_details->>'band' from events where id = z) = 'duplicate', 'same-day copy is flagged duplicate, not linked');
  -- themed edition: suggest, not auto
  d := pg_temp.ev('Tropical Friday Mardi Gras Edition', '2026-07-31', 'a');
  perform pg_temp.check((select series_match_details->>'band' from events where id = d) = 'suggest' and (select recurring_group_id from events where id = d) is null, 'themed edition is a suggestion');
  perform pg_temp.check(link_event_series(d, g) = g, 'manual link returns the series');
  perform pg_temp.check((select series_match_method from events where id = d) = 'manual' and (select recurring_group_id from events where id = d) = g, 'manual link into the suggested series');
  perform unlink_event_series(d);
  perform pg_temp.check((select recurring_group_id from events where id = d) is null and (select series_opt_out from events where id = d), 'unlink clears the series and opts out');
  perform pg_temp.check((select count(*) from events where recurring_group_id = g) = 3, 'unlink leaves the rest of the series');

  -- opt-out at insert time
  insert into events (title, event_date, venue_id, venue, start_time, series_opt_out)
  values ('Tropical Friday', '2026-08-07'::timestamp at time zone 'UTC', '00000000-0000-0000-0000-00000000000a', 'Brooksey''s Bar & Grill', '22:00', true) returning id into x;
  set constraints all immediate; set constraints all deferred;
  perform pg_temp.check((select recurring_group_id from events where id = x) is null, 'series_opt_out on insert skips the matcher');

  -- monthly first Thursday
  j1 := pg_temp.ev('Afro Plus Dancehall', '2026-01-01', 'b');
  j2 := pg_temp.ev('AFRO + DANCE HALL', '2026-02-05', 'b');
  j3 := pg_temp.ev('Afro+Dancehall', '2026-03-05', 'b');
  g := (select recurring_group_id from events where id = j3);
  perform pg_temp.check(g is not null and (select count(*) from events where recurring_group_id = g) = 3, 'monthly first-Thursday series with spelling variants');
  perform pg_temp.check((select recurring_frequency || ':' || recurring_monthly_ordinal || ':' || recurring_day_of_week from events where id = j3) = 'monthly:1:4', 'monthly, 1st, Thursday');

  -- junk titles: the identical file name links, different junk names do not
  j1 := pg_temp.ev('img 1845', '2026-04-19', 'b', null);
  j2 := pg_temp.ev('img 1845', '2026-05-19', 'b', null);
  perform pg_temp.check((select recurring_group_id from events where id = j1) = (select recurring_group_id from events where id = j2), 'identical junk title + monthly cadence links');
  j3 := pg_temp.ev('9d2d78e0 6564 4568 bf15 874d50bc76c0', '2026-06-19', 'b', null);
  perform pg_temp.check((select recurring_group_id from events where id = j3) is null, 'different junk title is not auto-linked');

  -- preview before the row exists
  select * into r from match_event_series_fields('Tropical Friday', '2026-08-14', '10 PM', '00000000-0000-0000-0000-00000000000a', null, null, null, null, 1);
  perform pg_temp.check(r.band = 'auto' and r.occurrences = 3 and r.frequency = 'weekly', 'preview RPC finds the series before insert');
  perform pg_temp.check((select count(*) from event_series_occurrences(a)) = 3, 'occurrence list for prev/next');
end $$;
\echo 'series smoke tests OK'
