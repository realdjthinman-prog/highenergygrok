-- test-only: events as they would already exist in the new DB (legacy ids kept in events.legacy_id)
insert into public.events (legacy_id, title, promoter, performers, venue, venue_address, city, state, event_date) values
 ('1', 'Spot Night', 'Big Promo Co', '"DJ Kay Slay, Newcomer MC & DJ Zed"', 'Club Nokai', '123 Main St', 'Atlanta', 'GA', '2026-01-01'),
 ('2', 'Brunch', 'Sunny Host', '["Beyoncé","Brand New Act"]', null, null, null, null, '2026-01-02'),
 ('3', 'Gala', 'TBA', '"Earth, Wind & Fire"', 'Warehouse Live', null, 'Houston', 'TX', '2026-01-03'),
 ('4', 'Late', 'Mystery Promo / Other Promo', '"DJ Mike feat. Solo Artist"', 'Totally Unknown', '5 Nowhere Rd, Reno, NV', null, null, '2026-01-04');
