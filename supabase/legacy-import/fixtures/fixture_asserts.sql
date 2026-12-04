\set ON_ERROR_STOP on
do $$
declare n int;
begin
  -- ── events (15) ──
  assert (select count(*) from events where legacy_id is not null) = 6, 'six events imported';
  assert (select count(*) from events where legacy_id is not null and legacy_extra::text like '%1234%') = 0 and not exists (select 1 from legacy.raw where data::text like '%1234%'), 'scanner_pin never copied';
  -- event 1: flyer path -> old-site URL, times parsed, tz from venue, UTC instants, ticketing downgraded, city/state from venue, genres deduped
  assert (select flyer_url from events where legacy_id = '1') = 'https://highenergy.app/storage/flyers/a.jpg';
  assert (select flyer_original_url from events where legacy_id = '1') = '/storage/flyers/a.jpg';
  assert (select start_time from events where legacy_id = '1') = '21:00' and (select end_time from events where legacy_id = '1') = '02:00';
  assert (select event_tz from events where legacy_id = '1') = 'America/New_York';
  assert (select starts_at from events where legacy_id = '1') = timestamptz '2026-01-02 02:00+00', 'starts_at 9pm EST = 02:00Z: ' || (select starts_at::text from events where legacy_id = '1');
  assert (select ends_at from events where legacy_id = '1') = timestamptz '2026-01-02 07:00+00', 'ends_at 2am next day';
  assert (select event_date from events where legacy_id = '1') = date '2026-01-01';
  assert (select ticketing_mode from events where legacy_id = '1') = 'display' and (select legacy_extra->>'legacy_ticketing_mode' from events where legacy_id = '1') = 'in_app';
  assert (select city || '/' || state from events where legacy_id = '1') = 'Atlanta/GA';
  assert (select genre_tags from events where legacy_id = '1') = array['afrobeats','dancehall'];
  assert (select performers from events where legacy_id = '1') = '[{"name": "DJ Kay Slay"}, {"name": "Newcomer MC"}, {"name": "DJ Zed"}]'::jsonb, 'performers jsonb: ' || (select performers::text from events where legacy_id = '1');
  assert (select ticket_pricing_tiers from events where legacy_id = '1') = '[{"label": "GA", "price": 20}]'::jsonb;
  assert not (select needs_review from events where legacy_id = '1'), 'event 1 is clean';
  assert (select created_at from events where legacy_id = '1') = timestamp '2026-01-01 10:00' ;
  -- event 2: no start time -> null (not flagged), /objects path, JSON-array performers
  assert (select start_time from events where legacy_id = '2') is null and (select starts_at from events where legacy_id = '2') is null;
  assert (select import_notes from events where legacy_id = '2') @> array['no_start_time','no_legacy_venue_id'];
  assert (select performers->0->>'name' from events where legacy_id = '2') = 'Beyoncé', 'json-escaped performer name';
  assert (select flyer_url from events where legacy_id = '2') = 'https://highenergy.app/objects/uploads/11111111-2222-3333-4444-555555555555';
  -- event 3: TBD time, 2001 date, dead dev host rewritten, hidden, venue tz default not needed (venue 3 has none -> default)
  assert (select needs_review from events where legacy_id = '3') and (select import_notes from events where legacy_id = '3') @> array['start_time_unparseable','date_out_of_range','tz_default'] and (select import_notes::text from events where legacy_id = '3') like '%flyer_dev_host%';
  assert (select flyer_url from events where legacy_id = '3') = 'https://highenergy.app/objects/uploads/abc' and (select is_hidden from events where legacy_id = '3');
  assert (select event_tz from events where legacy_id = '3') = 'America/Detroit';
  -- event 4: gs:// rewrite + flag, overnight end
  assert (select flyer_url from events where legacy_id = '4') = 'https://storage.googleapis.com/my-bucket/flyers/z.png' and (select needs_review from events where legacy_id = '4');
  assert (select ends_at - starts_at from events where legacy_id = '4') = interval '6 hours', 'overnight end = +1 day';
  -- event 5: signed URL kept as is but flagged for review; event 6: no flyer
  assert (select flyer_url from events where legacy_id = '5') like '%X-Goog-Signature%' and (select needs_review from events where legacy_id = '5');
  assert (select import_notes from events where legacy_id = '6') @> array['flyer_missing'] and (select flyer_url from events where legacy_id = '6') is null;
  -- media: the row for a missing event is skipped; urls normalized
  assert (select count(*) from event_media) = 2, 'two media rows (third has no event)';
  assert (select url from event_media where legacy_id = 'event_media:m1') = 'https://highenergy.app/objects/uploads/m1.mp4' and (select status from event_media where legacy_id = 'event_media:m2') = 'pending';
  -- ── links (16) with the he-migration fixture (he_fixture.sql) ──
  assert (select venue_id from events where legacy_id = '1') = '00000000-0000-4000-8000-0000000000a1', 'event 1 -> venue via venue_id_map';
  assert (select venue_id from events where legacy_id = '3') = '00000000-0000-4000-8000-0000000000a2', 'event 3 -> venue via venue_id_map';
  assert (select venue_id from events where legacy_id = '4') is null, 'unknown venue stays unlinked';
  assert (select count(*) from events where legacy_id is not null and venue_id is not null) = 2;
  assert (select event_id from event_people where legacy_participant_id = 'ep-1') = (select id from events where legacy_id = '1'), 'event_people relinked';
  assert (select event_id from event_people where legacy_participant_id = 'ep-3') is null, 'participant of an event that is not in the dump stays unlinked';
  assert (select event_id from event_venue where legacy_event_id = '1') = (select id from events where legacy_id = '1');
  assert (select event_id from flyer_corrections where legacy_id = 'fc-1') = (select id from events where legacy_id = '1');
  assert (select event_id from flyer_corrections where legacy_id = 'fc-2') is null;
  -- 17-style history is not loaded in this fixture; 25: nothing shared -> nothing flagged
end $$;
select 'LEGACY IMPORT ASSERTS PASSED' as result;
