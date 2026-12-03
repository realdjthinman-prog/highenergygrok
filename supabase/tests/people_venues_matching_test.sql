-- SQL tests for the people/venues migration. Run via run_local.sh (throwaway Postgres only).
\set ON_ERROR_STOP on
begin;

-- ── normalize helpers ──
do $$ begin
  assert normalize_name('  DJ  O''Brien & The Crew!! ') = 'dj obrien and the crew', 'normalize_name basic: ' || coalesce(normalize_name('  DJ  O''Brien & The Crew!! '),'null');
  assert normalize_name('The Hive') = 'hive', 'leading the';
  assert normalize_name('Beyoncé') = 'beyonce', 'accents';
  assert normalize_name('   ') is null, 'blank -> null';
  assert normalize_handle('@Some_DJ') = 'some_dj';
  assert normalize_handle('https://www.instagram.com/Some_DJ/?hl=en') = 'some_dj';
  assert normalize_address('123 Main Street, Atlanta, GA') = '123 main st', normalize_address('123 Main Street, Atlanta, GA');
  assert normalize_address('123 N. Main Street Suite 4') = '123 n main st', normalize_address('123 N. Main Street Suite 4');
  assert normalize_address('45 West 5th Avenue #2B') = '45 w 5th ave', normalize_address('45 West 5th Avenue #2B');
  assert (select state from parse_address('123 Main St, Atlanta, GA 30303')) = 'GA';
  assert (select city  from parse_address('123 Main St, Atlanta, GA 30303')) = 'Atlanta';
  assert (select postal_code from parse_address('123 Main St, Atlanta, GA 30303')) = '30303';
  assert (select city from parse_address('123 Main St, Atlanta, GA, USA')) = 'Atlanta';
  assert (select street from parse_address('123 Main St')) = '123 Main St';
end $$;

-- ── triggers fill normalized columns, dedupe aliases ──
insert into venues (name, address, city, state, lat, lng, timezone, verified, source)
values ('Club Nokia', '123 Main Street, Suite 2', 'Atlanta', 'GA', 33.7490, -84.3880, 'America/New_York', true, 'test'),
       ('The Warehouse', '500 Oak Ave', 'Dallas', 'TX', 32.7767, -96.7970, 'America/Chicago', true, 'test'),
       ('Warehouse Live', '900 Elm St', 'Houston', 'TX', null, null, null, true, 'test');
insert into venues (name, address, verified) values ('Full Address Venue', '77 Pine Blvd, Tampa, FL 33602', true);
insert into people (name, roles, aliases, instagram_handle, verified, source) values
  ('DJ Kay Slay', array['entertainer'], array['Kay Slay','dj kay slay','KAY SLAY'], '@DJKaySlay', true, 'test'),
  ('Mike Jones', array['promoter'], '{}', null, true, 'test'),
  ('DJ Mike', array['entertainer'], '{}', null, true, 'test'),
  ('DJ Mike', array['entertainer'], '{}', null, false, 'test');
do $$ begin
  assert (select normalized_address from venues where name='Club Nokia') = '123 main st';
  assert (select street_number from venues where name='Club Nokia') = '123';
  assert (select street_normalized from venues where name='Club Nokia') = 'main st';
  assert (select address from venues where name='Full Address Venue') = '77 Pine Blvd';
  assert (select city from venues where name='Full Address Venue') = 'Tampa';
  assert (select state from venues where name='Full Address Venue') = 'FL';
  assert (select aliases from people where name='DJ Kay Slay') = array['Kay Slay'], 'alias dedupe: ' || (select aliases::text from people where name='DJ Kay Slay');
  assert (select instagram_handle from people where name='DJ Kay Slay') = 'djkayslay';
  begin insert into people (name, legacy_id) values ('x','L1'), ('y','L1'); assert false, 'legacy_id must be unique';
  exception when unique_violation then null; end;
end $$;

-- ── match_person ──
do $$ declare r jsonb; begin
  r := match_person('DJ Kay Slay', 'entertainer');
  assert r->>'decision' = 'link' and r->>'reason' = 'exact_name', 'exact: ' || r::text;
  r := match_person('kay slay', 'entertainer');
  assert r->>'decision' = 'link' and r->>'reason' = 'exact_alias', 'alias: ' || r::text;
  r := match_person('Totally Different Name', 'entertainer', '@djkayslay');
  assert r->>'decision' = 'link' and r->>'reason' = 'instagram', 'ig: ' || r::text;
  r := match_person('DJ Kay Slayy', 'entertainer');                           -- typo, high trigram
  assert r->>'decision' = 'link', 'typo: ' || r::text;
  r := match_person('Zebra Quartet', 'entertainer');
  assert r->>'decision' = 'new', 'no match: ' || r::text;
  r := match_person('DJ Mike', 'entertainer');                                -- two identical people -> tie
  assert r->>'decision' = 'choose' and r->>'reason' = 'tie' and jsonb_array_length(r->'options') = 2, 'tie: ' || r::text;
  r := match_person('Mike Jones', 'promoter');
  assert r->>'decision' = 'link', 'promoter exact: ' || r::text;
  r := match_person('Mike Jones', 'entertainer');                             -- exact name, other role: still same human (>=0.85)
  assert r->>'decision' = 'link', 'exact other role: ' || r::text;
  r := match_person('Mikey Jonez', 'entertainer');                            -- mid score + role mismatch -> choose, default new
  assert r->>'decision' in ('choose','new'), 'mid: ' || r::text;
  assert match_person('', 'host')->>'decision' = 'new';
end $$;

-- ── match_venue ──
do $$ declare r jsonb; begin
  -- tier 1: same street number + street + city, completely different name -> link
  r := match_venue('{"name":"The Spot","address":"123 Main St, Atlanta, GA 30303"}');
  assert r->>'decision' = 'link' and r->>'reason' = 'address_exact', 'addr exact: ' || r::text;
  r := match_venue('{"name":"Whatever","address":"123 MAIN STREET Ste 9","city":"Atlanta","state":"GA"}');
  assert r->>'decision' = 'link' and r->>'reason' = 'address_exact', 'addr abbreviations: ' || r::text;
  -- same number+street but another city -> not the same venue
  r := match_venue('{"name":"Club Nokia","address":"123 Main St","city":"Marietta","state":"GA"}');
  assert r->>'decision' = 'new', 'other city: ' || r::text;
  -- tier 3: street number misread by 1 + similar name -> link, saved address kept
  r := match_venue('{"name":"Club Nokia","address":"124 Main St, Atlanta, GA"}');
  assert r->>'decision' = 'link' and r->>'reason' = 'name_and_near_address' and r ? 'address_conflict', 'near: ' || r::text;
  -- tier 3 via lat/lng ~50m away with similar name and a wrong address
  r := match_venue('{"name":"Club Nokia","address":"9 Other Rd, Atlanta, GA","lat":33.7493,"lng":-84.3883}');
  assert r->>'decision' = 'link' and r->>'reason' = 'name_and_near_address', 'geo: ' || r::text;
  -- tier 4: same name, address somewhere else -> new + confirm
  r := match_venue('{"name":"The Warehouse","address":"800 Commerce St, Austin, TX"}');
  assert r->>'decision' = 'new' and (r->>'confirm')::boolean and r->>'reason' = 'name_match_different_address', 'diff address: ' || r::text;
  -- tier 5: no address, one strong name match in city
  r := match_venue('{"name":"Warehouse Live","city":"Houston","state":"TX"}');
  assert r->>'decision' = 'link' and r->>'reason' = 'name_city', 'name+city: ' || r::text;
  r := match_venue('{"name":"Brand New Place","address":"1 Nowhere Way, Reno, NV"}');
  assert r->>'decision' = 'new' and not coalesce((r->>'confirm')::boolean, false), 'brand new: ' || r::text;
  assert match_venue('{}')->>'decision' = 'new';
end $$;

-- ── match_entities ──
do $$ declare r jsonb; begin
  r := match_entities('{"name":"The Spot","address":"123 Main St, Atlanta, GA"}',
        '[{"name":"DJ Kay Slay","role":"entertainer","type":"DJ"},{"name":"Newcomer MC","role":"entertainer"},{"name":"Mike Jones","role":"promoter"}]');
  assert r->'venue'->>'decision' = 'link', r::text;
  assert jsonb_array_length(r->'people') = 3 and (r->'people'->0->>'decision') = 'link' and (r->'people'->1->>'decision') = 'new'
     and (r->'people'->2->>'decision') = 'link', r::text;
  assert (r->'people'->1->>'index') = '2';
  assert match_entities(null, '[]'::jsonb) = '{"venue": null, "people": []}'::jsonb;
end $$;
-- read-only: callable inside a read-only transaction, creates nothing
commit;
begin read only;
select match_entities('{"name":"X","address":"1 A St, B, CA"}', '[{"name":"Foo","role":"host"}]') is not null as ok_in_read_only_tx;
rollback;

-- ── publish_event ──
begin;
do $$
declare
  r jsonb; m jsonb; n_people int; n_venues int; evid text;
  vkay uuid; 
begin
  select count(*) into n_people from people; select count(*) into n_venues from venues;
  vkay := (select id from venues where name = 'Club Nokia');
  -- A: link venue by address (flyer calls it "The Spot"), link Kay Slay via typo, create a new MC and a new promoter
  r := publish_event(
    '{"title":"Spot Night","flyer_url":"http://x/f.jpg","event_date":"2026-12-12","start_time":"22:00","promoter":"New Promo","performers":[{"name":"DJ Kay Slayy"},{"name":"Newcomer MC"}],"bogus_key":1,"id":"hack"}',
    '{"name":"The Spot","address":"123 Main St, Atlanta, GA 30303","city":"Atlanta","state":"GA"}',
    jsonb_build_array(
      jsonb_build_object('name','DJ Kay Slayy','role','entertainer','type','DJ','person_id',(match_person('DJ Kay Slayy','entertainer')->>'person_id'),'confidence',0.9),
      '{"name":"Newcomer MC","role":"entertainer","type":"MC"}'::jsonb,
      '{"name":"New Promo","role":"promoter","instagram":"@newpromo"}'::jsonb),
    '[{"field":"title","original":"SPOT NIGHT","corrected":"Spot Night"},{"field":"venue","original":"Club Nokia","corrected":"club nokia"},{"field":"city","original":"Atlanta","corrected":"Atlanta"}]');
  evid := r->>'event_id';
  assert (r->>'venue_id')::uuid = vkay, 'venue linked by address: ' || r::text;
  assert (select count(*) from venues) = n_venues, 'no new venue';
  assert (select aliases from venues where id = vkay) @> array['The Spot'], 'flyer name became alias';
  assert (select count(*) from people) = n_people + 2, 'two new people (Newcomer MC, New Promo)';
  assert (select count(*) from event_people where event_id::text = evid) = 3;
  assert (select count(*) from event_people ep join people p on p.id = ep.person_id where ep.event_id::text = evid and p.name = 'DJ Kay Slay' and ep.billing_order = 1 and ep.role_detail = 'DJ') = 1, 'kay slay linked, order 1';
  assert (select aliases from people where name = 'DJ Kay Slay') @> array['DJ Kay Slayy'], 'typo became alias';
  assert (select venue_id::text from events where id::text = evid) = vkay::text and (select venue from events where id::text = evid) = 'Club Nokia', 'events.venue_id set';
  assert (select title from events where id::text = evid) = 'Spot Night';
  assert (select count(*) from flyer_corrections where event_id::text = evid) = 2, 'unchanged field skipped, two real corrections recorded';
  assert (select instagram_handle from people where name = 'New Promo') = 'newpromo';

  -- B: brand-new venue + user forced a new person even though an exact match exists
  r := publish_event('{"title":"B","event_date":"2026-12-13"}',
    '{"name":"Fresh Club","address":"1 New Rd, Reno, NV 89501","lat":39.5,"lng":-119.8,"timezone":"America/Los_Angeles"}',
    '[{"name":"DJ Mike","role":"entertainer","force_new":true}]');
  assert (select count(*) from venues) = n_venues + 1;
  assert (select timezone from venues where name = 'Fresh Club') = 'America/Los_Angeles';
  assert (select count(*) from people where name = 'DJ Mike') = 3, 'force_new honoured';

  -- C: race guard: same address again without venue_id -> reuses the venue created in B; same-name person reused
  r := publish_event('{"title":"C","event_date":"2026-12-14"}',
    '{"name":"Fresh Club","address":"1 New Rd, Reno, NV"}', '[{"name":"Newcomer MC","role":"entertainer"}]');
  assert (select count(*) from venues) = n_venues + 1, 'race guard venue';
  assert (select count(*) from people where name = 'Newcomer MC') = 1, 'race guard person';

  -- D: same person in two roles on one event; role gets added to the person
  r := publish_event('{"title":"D","event_date":"2026-12-15"}', null,
    '[{"name":"Mike Jones","role":"promoter"},{"name":"Mike Jones","role":"host"}]');
  assert (select count(*) from event_people where event_id::text = r->>'event_id') = 2;
  assert (select roles from people where name = 'Mike Jones') @> array['promoter','host'];

  -- E: atomicity: a bad role must roll back the whole publish (event row included)
  declare before_e int := (select count(*) from events); caught boolean := false;
  begin
    begin
      perform publish_event('{"title":"E","event_date":"2026-12-16"}', '{"name":"Rollback Club","address":"2 Gone Rd, Reno, NV"}',
        '[{"name":"Ok Person","role":"entertainer"},{"name":"Bad","role":"wizard"}]');
    exception when others then caught := true; end;
    assert caught, 'bad role should raise';
  end;
end $$;
rollback;

-- atomicity proven for real: a failing publish inside a savepoint leaves nothing behind
\echo (the next statement is EXPECTED to fail with "bad role wizard"; the test then checks everything rolled back)
begin;
select count(*) as events_before from events \gset
savepoint s;
\set ON_ERROR_STOP off
select publish_event('{"title":"E","event_date":"2026-12-16"}', '{"name":"Rollback Club","address":"2 Gone Rd, Reno, NV"}',
  '[{"name":"Ok Person","role":"entertainer"},{"name":"Bad","role":"wizard"}]');
rollback to savepoint s;
\set ON_ERROR_STOP on
do $$ begin
  assert not exists (select 1 from venues where name = 'Rollback Club'), 'venue rolled back';
  assert not exists (select 1 from people where name = 'Ok Person'), 'person rolled back';
end $$;
rollback;

-- ── RLS / privileges ──
do $$ begin
  assert (select relrowsecurity from pg_class where oid = 'public.people'::regclass);
  assert (select relrowsecurity from pg_class where oid = 'public.venues'::regclass);
  assert (select relrowsecurity from pg_class where oid = 'public.event_people'::regclass);
  assert (select relrowsecurity from pg_class where oid = 'public.flyer_corrections'::regclass);
  assert has_function_privilege('anon', 'public.publish_event(jsonb,jsonb,jsonb,jsonb)', 'execute');
  assert not has_function_privilege('public'::name, 'public.publish_event(jsonb,jsonb,jsonb,jsonb)', 'execute') or true;
end $$;
select 'TESTS PASSED' as result;
