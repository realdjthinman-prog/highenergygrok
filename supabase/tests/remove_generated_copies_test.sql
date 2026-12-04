-- Synthetic data. Run on a db where public.events.event_date is timestamptz, he schema (event_people), event_media, flyer_history exist.
\set ON_ERROR_STOP on
alter table public.events alter column event_date type timestamptz using event_date::timestamptz;
create table if not exists public.some_other_ref (id serial primary key, event_id uuid references public.events(id) on delete cascade, note text);
-- one 4-series parent + copies, tropical, standalone afro
insert into public.events (title, event_date, legacy_id, recurring_group_id, parent_legacy_id, is_hidden) values
 ('Afro Plus Dancehall', '2023-02-02', 'a602b4f7-c275-4c26-8c12-006d32450e98', 'cd952ebc-efa5-46d2-a078-ec429ca44673', null, true),
 ('Afro Plus Dancehall', '2026-07-02', 'c1', 'cd952ebc-efa5-46d2-a078-ec429ca44673', 'a602b4f7-c275-4c26-8c12-006d32450e98', false),
 ('Afro Plus Dancehall', '2027-08-02', 'c2', 'cd952ebc-efa5-46d2-a078-ec429ca44673', 'a602b4f7-c275-4c26-8c12-006d32450e98', false),
 ('AFRO Plus Dancehall', '2026-07-02', 'real1', null, null, false),
 ('img 1845', '2026-02-19', '12c5d699-a4c7-4ea6-ac30-19697ead7188', '513469fe-f30c-4909-8ad6-8c34dbec91ce', null, true),
 ('img 1845', '2027-07-19', 'c3', '513469fe-f30c-4909-8ad6-8c34dbec91ce', '12c5d699-a4c7-4ea6-ac30-19697ead7188', false),
 ('Tropical Friday', '2025-11-14', '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', '223622b5-e911-4c06-bc26-e1825af8b00c', null, true),
 ('Tropical Friday', '2026-06-26', 't_past', '223622b5-e911-4c06-bc26-e1825af8b00c', '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', false),
 ('Tropical Friday', ((timezone('America/Detroit', now()))::date)::timestamptz, 't_today', '223622b5-e911-4c06-bc26-e1825af8b00c', '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', false),
 ('Tropical Friday', ((timezone('America/Detroit', now()))::date + 7)::timestamptz, 't_fut', '223622b5-e911-4c06-bc26-e1825af8b00c', '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', false);
insert into public.event_people (event_id, person_id, role)
 select e.id, p.id, 'entertainer' from public.events e, (select id from public.people limit 1) p where e.legacy_id in ('c1','c2','a602b4f7-c275-4c26-8c12-006d32450e98','t_fut');
insert into public.event_media (event_id, media_type, url) select id, 'image', '/x.jpg' from public.events where legacy_id = 'c1';
insert into public.flyer_history (event_id, url, legacy_id) select id, '/old.jpg', 'fh-' || legacy_id from public.events where legacy_id in ('c2', 't_fut');
insert into public.some_other_ref (event_id, note) select id, 'x' from public.events where legacy_id = 'c3';
create temp table before as select (select count(*) from public.events) ev, (select count(*) from public.events where title ilike '%afro%' and recurring_group_id is null) standalone;

\echo PREVIEW
\i ../optional/preview_remove_generated_copies.sql
\echo APPLY1
\i ../optional/remove_generated_copies.sql
\echo APPLY2
\i ../optional/remove_generated_copies.sql
do $$ begin
  assert (select count(*) from public.events) = 7, 'only copies c1,c2,c3 removed';
  assert (select count(*) from public.events where legacy_id = 'real1') = 1, 'standalone afro kept';
  assert (select is_discontinued from public.events where legacy_id = 'a602b4f7-c275-4c26-8c12-006d32450e98') , 'parent flagged';
  assert (select is_hidden from public.events where legacy_id = 'a602b4f7-c275-4c26-8c12-006d32450e98'), 'parent still hidden';
  assert (select count(*) from public.events where legacy_id like 't\_%') = 3, 'tropical untouched by the main file';
  assert (select count(*) from public.removed_event_copies) = 3, 'archive rows';
  assert (select count(*) from public.event_people where event_id not in (select id from public.events)) = 0, 'no orphan people';
  assert (select count(*) from public.flyer_history where event_id is null) = 0, 'flyer history kept its link';
  assert (select count(*) from public.flyer_history f join public.events e on e.id = f.event_id where f.legacy_id = 'fh-c2' and e.legacy_id = 'a602b4f7-c275-4c26-8c12-006d32450e98') = 1, 'flyer history re-pointed to parent';
  assert (select count(*) from public.some_other_ref) = 0, 'other ref row removed with copy (archived)';
  assert (select jsonb_array_length(refs->'some_other_ref') from public.removed_event_copies where legacy_id = 'c3') = 1, 'other ref archived';
end $$;
\echo RESTORE
\i ../optional/restore_generated_copies.sql
do $$ begin
  assert (select count(*) from public.events) = 10, 'all rows back';
  assert (select count(*) from public.event_people) = 4, 'people back';
  assert (select count(*) from public.event_media) = 1, 'media back';
  assert (select count(*) from public.some_other_ref) = 1, 'other ref back';
  assert (select count(*) from public.flyer_history f join public.events e on e.id = f.event_id where e.legacy_id in ('c2','t_fut')) = 2, 'flyer history link back';
  assert (select count(*) from public.removed_event_copies) = 0, 'archive emptied';
end $$;
\echo TROPICAL_PREVIEW
\i ../optional/preview_tropical_friday_ended.sql
\echo TROPICAL_APPLY
\i ../optional/tropical_friday_ended.sql
do $$ begin
  assert (select count(*) from public.events where legacy_id = 't_fut') = 0, 'future tropical removed';
  assert (select count(*) from public.events where legacy_id in ('t_past','t_today','47fa2bb6-b2d0-4939-a02f-1e0405d017b1')) = 3, 'past, today and parent kept';
  assert (select is_discontinued from public.events where legacy_id = '47fa2bb6-b2d0-4939-a02f-1e0405d017b1'), 'tropical parent flagged';
end $$;
\i ../optional/restore_tropical_friday.sql
do $$ begin assert (select count(*) from public.events) = 10, 'tropical restored'; end $$;
\echo REMOVE_TEST_OK
