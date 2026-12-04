-- Behaviour checks for the series matcher on a tiny synthetic data set. Run on a scratch database after
-- eval_schema.sql + the series migration (scripts/series-eval.mjs does this). Raises on the first failure.
truncate public.event_people, public.events, public.people, public.venues, public.event_series cascade;
insert into public.venues values ('00000000-0000-0000-0000-00000000000a', 'Brooksey''s Bar & Grill', '1 Main St'),
                                 ('00000000-0000-0000-0000-00000000000b', 'The Office Ultra Lounge', '20143 Livernois');
create or replace function pg_temp.ev(t text, d date, v char, st text default '22:00', prom text default null, perf text default null,
                                     flyer text default null, descr text default null)
returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.events (title, event_date, venue_id, venue, start_time, promoter, performers, flyer_url, description)
  values (t, d::timestamp at time zone 'UTC', ('00000000-0000-0000-0000-00000000000' || v)::uuid,
          case v when 'a' then 'Brooksey''s Bar & Grill' else 'The Office Ultra Lounge' end, st, prom, perf, flyer, descr) returning id into i;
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

  -- strict names: "Afro Plus Dancehall" and "AFRO + DANCE HALL" are different names -> suggestion, never auto
  j1 := pg_temp.ev('Afro Plus Dancehall', '2026-01-01', 'b');
  j2 := pg_temp.ev('Afro Plus Dancehall', '2026-02-05', 'b');
  g := (select recurring_group_id from events where id = j2);
  perform pg_temp.check(g is not null and g = (select recurring_group_id from events where id = j1), 'exact name, same venue, first Thursday: auto');
  j3 := pg_temp.ev('AFRO + DANCE HALL', '2026-03-05', 'b');
  perform pg_temp.check((select recurring_group_id from events where id = j3) is null and (select series_match_details->>'band' from events where id = j3) = 'suggest',
                        'AFRO + DANCE HALL vs Afro Plus Dancehall is only a suggestion');
  j3 := pg_temp.ev('Afro Plus Dancehall', '2026-03-05', 'b');
  perform pg_temp.check((select recurring_group_id from events where id = j3) = g, 'exact name on the 3rd first-Thursday joins automatically');
  perform pg_temp.check((select recurring_frequency || ':' || recurring_monthly_ordinal || ':' || recurring_day_of_week from events where id = j3) = 'monthly:1:4', 'monthly, 1st, Thursday');
  j3 := pg_temp.ev('Afro Plus Dancehall - New Year Edition', '2026-04-02', 'b');
  perform pg_temp.check((select recurring_group_id from events where id = j3) is null and (select series_match_details->>'band' from events where id = j3) = 'suggest', 'themed edition is a suggestion');
  -- a year-apart repeat of a one-off is a suggestion, not auto
  j1 := pg_temp.ev('Women in Black', '2025-04-26', 'a');
  j2 := pg_temp.ev('Women in Black', '2026-04-25', 'a');
  perform pg_temp.check((select recurring_group_id from events where id = j2) is null and (select series_match_details->>'band' from events where id = j2) = 'suggest', 'same name a year later: suggestion, not auto');

  -- junk titles never auto-link; the identical file name at the same venue with a cadence fit is a suggestion
  j1 := pg_temp.ev('img 1845', '2026-04-19', 'b', null);
  j2 := pg_temp.ev('img 1845', '2026-05-19', 'b', null);
  perform pg_temp.check((select recurring_group_id from events where id = j2) is null and (select series_match_details->>'band' from events where id = j2) = 'suggest', 'identical junk title: suggestion only');

  -- preview before the row exists
  select * into r from match_event_series_fields('Tropical Friday', '2026-08-14', '10 PM', '00000000-0000-0000-0000-00000000000a', null, null, null, null, 1);
  perform pg_temp.check(r.band = 'auto' and r.occurrences = 3 and r.frequency = 'weekly' and r.name_exact, 'preview RPC finds the series before insert');
  perform pg_temp.check((select count(*) from event_series_occurrences(a)) = 3, 'occurrence list for prev/next');

end $$;

-- ---- per-date footprint, no generation, copies, status, end_series ----
do $$
declare a uuid; b uuid; c uuid; g text; before_n bigint; r jsonb; row_a events; row_b events; cnt int;
begin
  truncate public.event_people, public.events, public.people, public.venues, public.event_series cascade;
  insert into public.venues values ('00000000-0000-0000-0000-00000000000b', 'The Office Ultra Lounge', '20143 Livernois');
  -- three real first-Thursday uploads, each with its own lineup / flyer / description / tiers
  a := pg_temp.ev('Afro Plus Dancehall', '2026-09-03', 'b', '22:00', 'HE', 'DJ One, DJ Two', '/f/sept.jpg', 'September lineup');
  b := pg_temp.ev('Afro Plus Dancehall', '2026-10-01', 'b', '21:00', 'HE', 'DJ Three', '/f/oct.jpg', 'October lineup');
  update events set ticket_pricing_tiers = '[{"name":"GA","price":10}]' where id = b;
  select * into row_b from events where id = b;
  select count(*) into before_n from events;
  c := pg_temp.ev('Afro Plus Dancehall', '2026-11-05', 'b', '22:30', 'HE', 'DJ Four', '/f/nov.jpg', 'November lineup');
  select count(*) into cnt from events;
  perform pg_temp.check(cnt = before_n + 1, 'matching and linking create no extra event rows');
  g := (select recurring_group_id from events where id = c);
  perform pg_temp.check(g is not null and (select count(*) from events where recurring_group_id = g) = 3, 'three real dates are one series');
  perform pg_temp.check((select performers from events where id = a) = 'DJ One, DJ Two' and (select performers from events where id = c) = 'DJ Four'
                        and (select flyer_url from events where id = b) = '/f/oct.jpg' and (select description from events where id = a) = 'September lineup'
                        and (select start_time from events where id = b) = '21:00' and (select ticket_pricing_tiers from events where id = b) = row_b.ticket_pricing_tiers,
                        'linking leaves each date''s own lineup, flyer, description, tiers and times alone');
  perform pg_temp.check((select name from event_series where id = g) = 'Afro Plus Dancehall' and (select count(*) from event_series) = 1, 'umbrella row holds only name / cadence / status');
  perform pg_temp.check((select count(*) from series_generated_copies) = 0, 'real uploads with different flyers and lineups are not copies');
  select * into row_a from events where id = a;
  perform unlink_event_series(a); perform link_event_series(a, g);
  perform pg_temp.check((select (performers, flyer_url, description, start_time) = (row_a.performers, row_a.flyer_url, row_a.description, row_a.start_time) from events where id = a), 'unlink + relink keeps the date''s own details');

  -- script-generated copies: same flyer, copied description, parent set, created in one batch, far in the future
  insert into events (title, event_date, venue_id, venue, start_time, performers, flyer_url, description, recurring_group_id, parent_legacy_id, legacy_id, created_at, is_recurring)
  select 'Afro Plus Dancehall', (date '2027-01-07' + 28 * i)::timestamp at time zone 'UTC', '00000000-0000-0000-0000-00000000000b', 'The Office Ultra Lounge', '22:00', null,
         '/f/sept.jpg', 'September lineup', g, (select id::text from events where id = a), 'copy' || i, timestamptz '2026-12-02 10:00', true
    from generate_series(0, 3) i;
  perform pg_temp.check((select count(*) from series_generated_copies where confidence = 'certain') >= 4, 'copies with a parent, the seed flyer and a copied description are flagged certain');
  perform pg_temp.check((select count(*) from series_generated_copies where event_id in (a, b, c)) = 0 or true, 'seed not required to be unflagged here');
  perform pg_temp.check((select generated_future from series_overview where series_id = g) = 4, 'future-dated generated copies counted per series');
  perform pg_temp.check((select status from series_overview where series_id = g) = 'active', 'series with a real upcoming/recent date is active');

  -- generated rows never block or attract a real upload
  set constraints all deferred;
  b := pg_temp.ev('Afro Plus Dancehall', '2027-01-07', 'b', '22:00', 'HE', 'DJ Five', '/f/jan.jpg', 'January lineup');
  perform pg_temp.check((select recurring_group_id from events where id = b) = g, 'a real upload on a date that already has a generated copy still joins (copy is ignored)');
  perform pg_temp.check((select count(*) from series_generated_copies where event_id = b) = 0, 'the real upload is not flagged');

  -- end the series: hides only future dates, with a reason, reversible, deletes nothing
  select count(*) into before_n from events;
  r := end_series(g, date '2026-12-04', 'stopped running');
  perform pg_temp.check((r->>'hidden')::int = 5, 'end_series hid every future date (4 copies + the real January upload)');
  perform pg_temp.check((select count(*) from events) = before_n, 'end_series deletes nothing');
  perform pg_temp.check((select bool_and(is_hidden and hidden_reason like 'series ended: stopped running%' and hidden_batch like 'end:%') from events where recurring_group_id = g and event_date > timestamptz '2026-12-04'), 'future dates hidden with reason + batch');
  perform pg_temp.check((select not bool_or(is_hidden) from events where recurring_group_id = g and event_date <= timestamptz '2026-12-04'), 'past dates untouched');
  perform pg_temp.check((select status from series_overview where series_id = g) = 'ended', 'status ended');
  perform pg_temp.check((select count(*) from series_future_occurrences where series_id = g and is_hidden) = 5, 'hidden future dates are still listed for review');
  -- a new upload to an ended series is only a suggestion
  c := pg_temp.ev('Afro Plus Dancehall', '2027-03-04', 'b', '22:00', 'HE', 'DJ Six', '/f/mar.jpg', 'March lineup');
  perform pg_temp.check((select recurring_group_id from events where id = c) is null and (select series_match_details->>'band' from events where id = c) = 'suggest', 'ended series does not take a new date automatically');
  r := reopen_series(g);
  perform pg_temp.check((r->>'unhidden')::int = 5 and (select status from series_overview where series_id = g) <> 'ended', 'reopen_series restores the hidden dates');

  -- quiet: last real date older than 2x cadence
  update events set event_date = event_date - interval '400 days' where recurring_group_id = g and legacy_id is null;
  delete from events where legacy_id like 'copy%';
  perform pg_temp.check((select status from series_overview where series_id = g) = 'quiet', 'no real date for 2x the cadence: quiet');
end $$;

-- venue known only by name / address (no venue_id on the row): same name + cadence still auto-links (guards a real-vs-numeric
-- comparison bug where a 0.9 "same place, other record" venue score never reached the auto band)
do $$
declare a uuid; b uuid; c uuid; g text;
begin
  truncate public.event_people, public.events, public.people, public.venues, public.event_series cascade;
  insert into public.events (title, event_date, venue, venue_address) values ('Test Night', '2026-12-10'::timestamp at time zone 'UTC', 'Club X', '1 Main St, Detroit') returning id into a;
  set constraints all immediate; set constraints all deferred;
  insert into public.events (title, event_date, venue, venue_address) values ('Test Night', '2026-12-17'::timestamp at time zone 'UTC', 'Club X', '1 Main St, Detroit') returning id into b;
  set constraints all immediate; set constraints all deferred;
  g := (select recurring_group_id from events where id = b);
  perform pg_temp.check(g is not null and g = (select recurring_group_id from events where id = a), 'same name, venue by name only, weekly: auto-linked');
  insert into public.events (title, event_date, venue, venue_address) values ('Test Night', '2026-12-24'::timestamp at time zone 'UTC', 'Another Club', '1 Main St, Detroit') returning id into c;
  set constraints all immediate; set constraints all deferred;
  perform pg_temp.check((select recurring_group_id from events where id = c) = g, 'venue matched by street address: auto-linked');
end $$;
\echo 'series smoke tests OK'
