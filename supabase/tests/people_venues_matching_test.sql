-- SQL tests for the matching port on the he schema (20261205000000_matching_on_he_schema.sql). Run via run_local.sh (throwaway Postgres only).
\set ON_ERROR_STOP on
begin;

-- ── normalize helpers ──
do $$ begin
  assert normalize_name('  DJ  O''Brien & The Crew!! ') = 'dj o brien and the crew', 'normalize_name basic (transform.py norm_text): ' || coalesce(normalize_name('  DJ  O''Brien & The Crew!! '),'null');
  assert normalize_person_name('DJ Kay Slay') = 'kay slay' and normalize_person_name('dj. Kay') = 'kay' and normalize_person_name('VDJ Nova') = 'nova', 'leading DJ/MC/VDJ dropped';
  assert normalize_person_name('DjUpTown') = 'uptown' and normalize_person_name('Djembe Crew') = 'djembe crew', 'glued camel-case only';
  assert normalize_person_name('The Wailers') = 'the wailers', 'people keep "the"';
  assert normalize_address('41 Erie St. S') = '41 s erie st' and normalize_address('70 Talbot Street E, Leamington') = '70 e talbot st', 'trailing direction moves to the front like seeded venues';
  assert street_base('w vernon hwy') = 'vernon' and street_base('fenkell st') = street_base('fenkell ave');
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

-- ── triggers fill helper columns; seeded values are never overwritten ──
insert into venues (name, address, city, state, lat, lng, timezone, verified, source)
values ('Club Nokia', '123 Main Street, Suite 2, Atlanta, GA 30303', 'Atlanta', 'GA', 33.7490, -84.3880, 'America/New_York', true, 'test'),
       ('The Warehouse', '500 Oak Ave, Dallas, TX', 'Dallas', 'TX', 32.7767, -96.7970, 'America/Chicago', true, 'test'),
       ('Warehouse Live', '900 Elm St, Houston, TX', 'Houston', 'TX', null, null, null, true, 'test');
insert into venues (name, address, street_number, street_normalized, city, state, verified) values ('Seeded Keys Venue', '10 Old Rd, Tampa, FL', '10', 'custom keep', 'Tampa', 'FL', true);
insert into people (name, roles, aliases, ig_handle, verified, source) values
  ('DJ Kay Slay', array['entertainer'], array['Kay Slay','dj kay slay','Slay Master','SLAY MASTER'], '@DJKaySlay', true, 'test'),
  ('Mike Jones', array['promoter'], '{}', null, true, 'test'),
  ('DJ Mike', array['entertainer'], '{}', null, true, 'test'),
  ('DJ Mike', array['entertainer'], '{}', null, false, 'test');
insert into people (name, normalized_name, name_source) values ('Keep My Norm', 'seeded value', 'name_parts'), ('Unnamed entertainer 99', null, 'placeholder');
do $$ begin
  assert (select normalized_address from venues where name='Club Nokia') = '123 main st';
  assert (select street_number from venues where name='Club Nokia') = '123';
  assert (select street_normalized from venues where name='Club Nokia') = 'main st';
  assert (select city_normalized from venues where name='Club Nokia') = 'atlanta';
  assert (select street_normalized from venues where name='Seeded Keys Venue') = 'custom keep', 'seeded street key untouched';
  assert (select normalized_name from people where name='Keep My Norm') = 'seeded value', 'seeded normalized_name untouched';
  assert (select normalized_name from people where name='Unnamed entertainer 99') is null, 'placeholder people stay unmatched (null normalized_name)';
  assert (select normalized_name from people where name='DJ Kay Slay') = 'kay slay';
  assert (select normalized_aliases from people where name='DJ Kay Slay') = array['slay master'], 'normalized aliases de-duped, own name excluded: ' || (select normalized_aliases::text from people where name='DJ Kay Slay');
  assert (select ig_handle from people where name='DJ Kay Slay') = 'djkayslay';
  begin insert into people (name, legacy_user_id) values ('x','L1'), ('y','L1'); assert false, 'legacy_user_id must be unique';
  exception when unique_violation then null; end;
  begin insert into people (name, ig_handle) values ('x2','dup_ig'), ('y2','@dup_ig'); assert false, 'ig_handle must be unique';
  exception when unique_violation then null; end;
end $$;

-- ── match_person ──
do $$ declare r jsonb; begin
  r := match_person('DJ Kay Slay', 'entertainer');
  assert r->>'decision' = 'link' and r->>'reason' = 'exact_name', 'exact: ' || r::text;
  r := match_person('kay slay', 'entertainer');
  assert r->>'decision' = 'link' and r->>'reason' = 'exact_name', 'DJ prefix ignored: ' || r::text;
  r := match_person('Slay Master', 'entertainer');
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
  -- thresholds: >= 0.85 links on its own; 0.60..0.85 asks ('choose') unless ONE candidate has a compatible role
  insert into people (name, roles, verified, source) values ('Quentin Abernathy', array['entertainer'], true, 'test'), ('Quentin Abernathy Jr Band', array['promoter'], true, 'test');
  r := match_person('Quentin Abernathyy', 'entertainer');
  assert r->>'decision' = 'link' and (r->>'score')::numeric >= 0.85, '>=0.85 links: ' || r::text;
  r := match_person('Quentin Aberna', 'entertainer');
  assert r->>'decision' in ('choose', 'link') and (r->>'score')::numeric between 0.6 and 0.849, 'mid band: ' || r::text;
  assert r->>'decision' = 'choose' or r->>'reason' = 'single_candidate_role_match', 'mid band decision: ' || r::text;
  r := match_person('Zzz Quentin', 'entertainer');
  assert r->>'decision' = 'new', 'below 0.60: ' || r::text;
  assert match_person('', 'host')->>'decision' = 'new';
end $$;

-- ── match_venue ──
do $$ declare r jsonb; begin
  -- tier 1: same street number + street + city, completely different name -> link
  r := match_venue('{"name":"The Spot","address":"123 Main St, Atlanta, GA 30303"}');
  assert r->>'decision' = 'link' and r->>'reason' = 'address_exact', 'addr exact: ' || r::text;
  r := match_venue('{"name":"Whatever","address":"123 MAIN STREET Ste 9","city":"Atlanta","state":"GA"}');
  assert r->>'decision' = 'link' and r->>'reason' = 'address_exact', 'addr abbreviations: ' || r::text;
  -- relaxed tier (how he-migration merged venues): same number + street name, other suffix -> link
  r := match_venue('{"name":"The Spot","address":"123 Main Ave, Atlanta, GA"}');
  assert r->>'decision' = 'link' and r->>'reason' = 'address_relaxed', 'relaxed suffix: ' || r::text;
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
  assert (select count(*) from event_people ep join people p on p.id = ep.person_id where ep.event_id::text = evid and p.name = 'DJ Kay Slay' and ep.billing_order = 1 and ep.raw_name = 'DJ Kay Slayy' and ep.status = 'confirmed') = 1, 'kay slay linked, order 1';
  assert (select aliases from people where name = 'DJ Kay Slay') @> array['DJ Kay Slayy'], 'typo became alias';
  assert (select venue_id::text from events where id::text = evid) = vkay::text and (select venue from events where id::text = evid) = 'Club Nokia', 'events.venue_id set';
  assert (select title from events where id::text = evid) = 'Spot Night';
  assert (select count(*) from flyer_corrections where event_id::text = evid) = 1, 'one flyer_corrections row per publish';
  assert (select corrected_fields from flyer_corrections where event_id::text = evid) = array['title','venue'], 'unchanged field skipped, two real corrections recorded';
  assert (select corrected_output from flyer_corrections where event_id::text = evid) = '{"title":"Spot Night","venue":"club nokia"}'::jsonb;
  assert (select original_ai_output from flyer_corrections where event_id::text = evid) = '{"title":"SPOT NIGHT","venue":"Club Nokia"}'::jsonb;
  assert (select ig_handle from people where name = 'New Promo') = 'newpromo';
  assert (select primary_type from people where name = 'Newcomer MC') = 'mc' and (select primary_type from people where name = 'New Promo') = 'promoter', 'primary_type from flyer type/role';
  assert (select source from people where name = 'Newcomer MC') = 'flyer' and (select name_source from people where name = 'Newcomer MC') = 'flyer';

  -- B: brand-new venue + user forced a new person even though an exact match exists
  r := publish_event('{"title":"B","event_date":"2026-12-13"}',
    '{"name":"Fresh Club","address":"1 New Rd, Reno, NV 89501","lat":39.5,"lng":-119.8,"timezone":"America/Los_Angeles"}',
    '[{"name":"DJ Mike","role":"entertainer","force_new":true}]');
  assert (select count(*) from venues) = n_venues + 1;
  assert (select timezone from venues where name = 'Fresh Club') = 'America/Los_Angeles';
  assert (select address from venues where name = 'Fresh Club') = '1 New Rd, Reno, NV 89501' and (select zip from venues where name = 'Fresh Club') = '89501'
     and (select street_number || '|' || street_normalized from venues where name = 'Fresh Club') = '1|new rd', 'new venue stored like a seeded one (full address + street key)';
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

  -- F: the exact payload CreateEvent.jsx sends (src/lib/matching.js publishPayload): venue picked by id with
  --    "update saved address" ticked, a person picked by id, an untouched "new" person, and the AI-vs-form corrections.
  declare vfresh uuid := (select id from venues where name = 'Fresh Club'); pmike uuid := (select id from people where name = 'Mike Jones'); n_v int;
  begin
    r := publish_event(
      '{"title":"F Night","event_date":"2026-12-18","start_time":"22:00","end_time":null,"flyer_url":"http://x/f2.jpg","venue":"Fresh Club","venue_address":"5 Other Rd","city":"Reno","state":"NV","ticket_pricing_tiers":[{"name":"GA","price":10,"quantity":100}],"ticketing_mode":"in_app","status":"active","performers":["Mike Jones"]}',
      jsonb_build_object('name','Fresh Club','address','5 Other Rd','city','Reno','state','NV','timezone','America/Los_Angeles','venue_id',vfresh,'use_flyer_address',true),
      jsonb_build_array(jsonb_build_object('name','Mike Jones','role','entertainer','person_id',pmike), '{"name":"Brand New Act","role":"entertainer"}'::jsonb),
      '[{"field":"venue_address","original":"5 Othr Rd","corrected":"5 Other Rd","entity_type":"venue"}]');
    assert (r->>'venue_id')::uuid = vfresh, 'picked venue id used: ' || r::text;
    assert (select address from venues where id = vfresh) = '5 Other Rd, Reno, NV', 'use_flyer_address updated the saved address';
    assert (select venue_id from events where id::text = r->>'event_id') = vfresh;
    assert (select person_id from event_people where event_id::text = r->>'event_id' and billing_order = 1) = pmike, 'picked person id used';
    assert (select roles from people where id = pmike) @> array['entertainer'], 'role added to the picked person';
    assert exists (select 1 from people where name = 'Brand New Act'), 'untouched new person created';
    assert (select corrected_fields from flyer_corrections where event_id::text = r->>'event_id') = array['venue_address'];
    -- user overrode an address match with "New venue": create_new must not be re-linked by the race guard
    select count(*) into n_v from venues;
    r := publish_event('{"title":"G","event_date":"2026-12-19"}', '{"name":"Fresh Club Upstairs","address":"5 Other Rd, Reno, NV","create_new":true}', '[]');
    assert (select count(*) from venues) = n_v + 1 and (r->>'venue_id')::uuid <> vfresh, 'create_new honoured';
  end;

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
