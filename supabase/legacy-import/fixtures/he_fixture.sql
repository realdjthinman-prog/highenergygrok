-- SYNTHETIC he-migration-shaped rows (no real data), loaded after the he schema in tests. Mirrors what he seed.sql produces.
-- Legacy venue / event ids match fixtures/fake_backup.sql (venues 1..4, events 1..6).
insert into public.venues (id, legacy_ids, name, normalized_name, address, address_raw, street_number, street_normalized, city, state, zip, timezone, address_missing)
values ('00000000-0000-4000-8000-0000000000a1', array['1','2'], 'Fixture Club Nokai', 'fixture club nokai', '456 Fixture Rd, Atlanta, GA 30303', '456 Fixture Rd', '456', 'fixture rd', 'Atlanta', 'GA', '30303', 'America/New_York', false),
       ('00000000-0000-4000-8000-0000000000a2', array['3'], 'Fixture Warehouse Live', 'fixture warehouse live', '900 Fixture Elm St, Houston, TX', '900 Fixture Elm St', '900', 'fixture elm st', 'Houston', 'TX', null, null, false);
insert into public.venue_id_map (legacy_venue_id, venue_id) values
  ('1', '00000000-0000-4000-8000-0000000000a1'), ('2', '00000000-0000-4000-8000-0000000000a1'), ('3', '00000000-0000-4000-8000-0000000000a2');

insert into public.people (id, legacy_user_id, legacy_user_ids, name, normalized_name, aliases, primary_type, roles, verified, name_source, type_source)
values ('00000000-0000-4000-8000-0000000000b1', 'u-1', array['u-1'], 'Fixture Person One', 'fixture person one', '{}', 'artist', array['entertainer'], true, 'name_parts', 'default'),
       ('00000000-0000-4000-8000-0000000000b2', 'u-2', array['u-2'], 'Unnamed entertainer 1234abcd', null, '{}', 'artist', array['entertainer'], false, 'placeholder', 'default');

insert into public.event_people (legacy_participant_id, legacy_event_id, person_id, role, status, billing_order, raw_name) values
  ('ep-1', '1', '00000000-0000-4000-8000-0000000000b1', 'entertainer', 'confirmed', 1, 'Fixture Person One'),
  ('ep-2', '2', '00000000-0000-4000-8000-0000000000b1', 'host', 'confirmed', 1, 'Fixture Person One'),
  ('ep-3', '99', '00000000-0000-4000-8000-0000000000b1', 'entertainer', 'confirmed', 1, 'orphan: event not in dump');

insert into public.event_venue (legacy_event_id, venue_id, method) values
  ('1', '00000000-0000-4000-8000-0000000000a1', 'legacy_venue_id'), ('4', null, 'unmatched');

insert into public.flyer_corrections (legacy_id, legacy_event_id, flyer_url, original_ai_output, corrected_output, corrected_fields) values
  ('fc-1', '1', '/storage/flyers/a.jpg', '{"time":"20:00"}', '{"startTime":"21:00"}', array['startTime']),
  ('fc-2', '99', '/storage/flyers/x.jpg', '{}', '{}', '{}');
