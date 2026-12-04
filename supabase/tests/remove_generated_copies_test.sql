-- Synthetic data. Run on a db where public.events.event_date is timestamptz, he schema (event_people), event_media, flyer_history exist.
\set ON_ERROR_STOP on
alter table public.events alter column event_date type timestamptz using event_date::timestamptz;
create table if not exists public.some_other_ref (id serial primary key, event_id uuid references public.events(id) on delete cascade, note text);
insert into public.events (title, event_date, legacy_id, recurring_group_id, parent_legacy_id, is_hidden, is_recurring, recurring_frequency, flyer_url) values
 ('Afro Plus Dancehall', '2023-02-02', 'a602b4f7-c275-4c26-8c12-006d32450e98', 'cd952ebc-efa5-46d2-a078-ec429ca44673', null, true, true, 'monthly', '/storage/flyers/img_2838.jpeg'),
 ('Afro Plus Dancehall', '2026-07-02', 'c1', 'cd952ebc-efa5-46d2-a078-ec429ca44673', 'a602b4f7-c275-4c26-8c12-006d32450e98', false, true, 'monthly', '/storage/flyers/img_2838.jpeg'),
 ('Afro Plus Dancehall', '2027-08-02', 'c2', 'cd952ebc-efa5-46d2-a078-ec429ca44673', 'a602b4f7-c275-4c26-8c12-006d32450e98', false, true, 'monthly', '/storage/flyers/img_2838.jpeg'),
 ('AFRO Plus Dancehall', '2026-07-02', 'real1', null, null, false, false, null, '/storage/flyers/real.jpg'),
 ('img 1845', '2026-02-19', '12c5d699-a4c7-4ea6-ac30-19697ead7188', '513469fe-f30c-4909-8ad6-8c34dbec91ce', null, true, true, 'monthly', '/storage/flyers/img_1845.png'),
 ('img 1845', '2027-07-19', 'c3', '513469fe-f30c-4909-8ad6-8c34dbec91ce', '12c5d699-a4c7-4ea6-ac30-19697ead7188', false, true, 'monthly', '/storage/flyers/img_1845.png'),
 ('Tropical Friday', '2025-11-14', '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', '223622b5-e911-4c06-bc26-e1825af8b00c', null, true, true, 'weekly', '/storage/flyers/TF.jpg'),
 ('Tropical Friday', '2026-06-26', 't_past', '223622b5-e911-4c06-bc26-e1825af8b00c', '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', false, true, 'weekly', '/storage/flyers/TF.jpg'),
 ('Tropical Friday', '2026-01-12', 't_case', '223622b5-e911-4c06-bc26-e1825af8b00c', '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', true, true, 'weekly', '/storage/flyers/1768255242983-tf.JPG'),
 ('Tropical Friday OWN FLYER', '2026-09-04', 't_own', '223622b5-e911-4c06-bc26-e1825af8b00c', '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', false, true, 'weekly', '/storage/flyers/another-night.jpg'),
 ('AFRO + DANCE HALL', '2022-09-01', '219bba3c-6bb3-4c2f-b829-477fec4ad1bc', '214afb54-0350-4960-a343-c330cb402a84', null, false, true, 'weekly', '/storage/flyers/a007.jpg'),
 ('AFRO + DANCE HALL', '2026-08-06', 'd1', '214afb54-0350-4960-a343-c330cb402a84', '219bba3c-6bb3-4c2f-b829-477fec4ad1bc', false, true, 'weekly', '/storage/flyers/a007.jpg');
insert into public.event_people (event_id, person_id, role)
 select e.id, p.id, 'entertainer' from public.events e, (select id from public.people limit 1) p where e.legacy_id in ('c1','c2','a602b4f7-c275-4c26-8c12-006d32450e98','d1');
insert into public.event_media (event_id, media_type, url) select id, 'image', '/x.jpg' from public.events where legacy_id = 'c1';
insert into public.flyer_history (event_id, url, legacy_id) select id, '/old.jpg', 'fh-' || legacy_id from public.events where legacy_id in ('c2', 'd1');
insert into public.some_other_ref (event_id, note) select id, 'x' from public.events where legacy_id = 'c3';

\echo PREVIEW
\i ../optional/preview_remove_generated_copies.sql
\echo APPLY1
\i ../optional/remove_generated_copies.sql
\echo APPLY2
\i ../optional/remove_generated_copies.sql
do $$ begin
  -- removed: c1 c2 c3 t_past t_case d1 + parents a602b4f7 12c5d699 47fa2bb6 = 9 ; kept: real1 t_own 219bba3c
  assert (select count(*) from public.events) = 12 - 9, 'row count';
  assert (select count(*) from public.events where legacy_id = 'real1') = 1, 'standalone afro kept';
  assert (select count(*) from public.events where legacy_id = 't_own') = 1, 'own-flyer row flagged and kept';
  assert (select is_recurring = false and is_hidden = false and recurring_group_id is null from public.events where legacy_id = '219bba3c-6bb3-4c2f-b829-477fec4ad1bc'), '2022 original is standalone';
  assert (select import_notes from public.events where legacy_id = '219bba3c-6bb3-4c2f-b829-477fec4ad1bc') = array['was_series_seed_parent:214afb54-0350-4960-a343-c330cb402a84'], 'note written once';
  assert (select count(*) from public.removed_event_copies) = 9, 'archive rows';
  assert (select count(*) from public.removed_event_copies where reason = 'seed_parent_junk_title' and batch_id like 'gen-copies-%') = 3, 'reason + batch';
  assert (select count(*) from public.event_people where event_id not in (select id from public.events)) = 0, 'no orphan people';
  assert (select count(*) from public.flyer_history) = 2 and (select count(*) from public.flyer_history where event_id is not null) = 0, 'flyer history rows kept, link cleared';
  assert (select count(*) from public.some_other_ref) = 0, 'other ref archived+removed';
  assert (select jsonb_array_length(refs->'some_other_ref') from public.removed_event_copies where legacy_id = 'c3') = 1, 'other ref archived';
end $$;
\echo PREVIEW_AFTER
\i ../optional/preview_remove_generated_copies.sql
\echo RESTORE
\i ../optional/restore_generated_copies.sql
do $$ begin
  assert (select count(*) from public.events) = 12, 'all rows back';
  assert (select count(*) from public.event_people) = 4, 'people back';
  assert (select count(*) from public.event_media) = 1, 'media back';
  assert (select count(*) from public.some_other_ref) = 1, 'other ref back';
  assert (select count(*) from public.flyer_history where event_id is not null) = 2, 'flyer history link back';
  assert (select count(*) from public.removed_event_copies) = 0, 'archive emptied';
end $$;
\echo REMOVE_TEST_OK
