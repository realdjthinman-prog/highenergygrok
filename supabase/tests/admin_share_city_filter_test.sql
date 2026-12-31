-- City filter for admin share tools (20270209000000_admin_share_city_filter.sql). Synthetic events only.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values ('00000000-0000-4000-a000-000000000013', 'admin-city@example.test') on conflict do nothing;
insert into public.app_admins (user_id) values ('00000000-0000-4000-a000-000000000013') on conflict do nothing;
create or replace function pg_temp.as_user(r text, sub text default null) returns void language plpgsql as $f$
begin perform set_config('request.jwt.claims', case when r is null then '' else json_build_object('role', r, 'sub', sub)::text end, true); end $f$;
create or replace function pg_temp.d(n int) returns timestamptz language sql as $f$
  select ((public.he_social_today() + n)::text || 'T12:00:00Z')::timestamptz $f$;

-- c1 Detroit, c2 Farmington Hills, c3 Redford (street only, city from another event at the venue), c4 Toledo,
-- c5 Windsor ON, c6 Leamington ON, c7 Chicago, c8 Laurel MD, c9 Takoma Park MD, c10 Philadelphia, c11 Upper Darby
insert into public.events (id, title, venue, venue_address, event_date, flyer_url, status, moderation_status) values
  ('cccccccc-0000-4000-8000-000000000001', 'C1 Detroit', 'Club Caribbean', '15331 Fenkell Ave, Detroit, MI 48227', pg_temp.d(3), 'https://pub-x.r2.dev/u/1.jpg', 'active', 'approved'),
  ('cccccccc-0000-4000-8000-000000000002', 'C2 Farmington', 'KOLA Lounge', '32523 Northwestern Hwy, Farmington Hills, MI', pg_temp.d(3), 'https://pub-x.r2.dev/u/2.jpg', 'active', 'approved'),
  ('cccccccc-0000-4000-8000-000000000003', 'C3 Redford street only', 'Caribbean Chill and Grill', '27206 Grand River Ave.', pg_temp.d(3), 'https://pub-x.r2.dev/u/3.jpg', 'active', 'approved'),
  ('cccccccc-0000-4000-8000-000000000013', 'C3b Redford peer', 'Caribbean Chill and Grill', '27206 Grand River Ave, Redford Township, MI 48240', pg_temp.d(-40), 'https://pub-x.r2.dev/u/13.jpg', 'active', 'approved'),
  ('cccccccc-0000-4000-8000-000000000004', 'C4 Toledo', 'Nuh Apology Lounge', '4216 Airport Highway, Toledo, OH', pg_temp.d(3), 'https://pub-x.r2.dev/u/4.jpg', 'active', 'approved'),
  ('cccccccc-0000-4000-8000-000000000005', 'C5 Windsor', 'Windsor Hall', '123 Ouellette Ave, Windsor, ON', pg_temp.d(3), 'https://pub-x.r2.dev/u/5.jpg', 'active', 'approved'),
  ('cccccccc-0000-4000-8000-000000000006', 'C6 Leamington', 'Leamington Hall', '70 Talbot Street. E, Leamington', pg_temp.d(4), 'https://pub-x.r2.dev/u/6.jpg', 'active', 'approved'),
  ('cccccccc-0000-4000-8000-000000000007', 'C7 Chicago', 'Masada', '2206 North California Avenue, Chicago, IL 60647', pg_temp.d(3), 'https://pub-x.r2.dev/u/7.jpg', 'active', 'approved'),
  ('cccccccc-0000-4000-8000-000000000008', 'C8 Laurel', 'The Caribe', '1 Main St, Laurel, MD', pg_temp.d(3), 'https://pub-x.r2.dev/u/8.jpg', 'active', 'approved'),
  ('cccccccc-0000-4000-8000-000000000009', 'C9 Takoma Park', 'Gentles Jamaican Kitchen', '6331 New Hampshire Ave, Takoma Park, MD', pg_temp.d(3), 'https://pub-x.r2.dev/u/9.jpg', 'active', 'approved'),
  ('cccccccc-0000-4000-8000-000000000010', 'C10 Philly', 'Reserve Lounge', '724 Arch St, Philadelphia, PA', pg_temp.d(3), 'https://pub-x.r2.dev/u/10.jpg', 'active', 'approved'),
  ('cccccccc-0000-4000-8000-000000000011', 'C11 Upper Darby', 'SA Lounge', '48 Garrett Rd, Upper Darby, PA', pg_temp.d(3), 'https://pub-x.r2.dev/u/11.jpg', 'active', 'approved');

create or replace function pg_temp.titles(f jsonb) returns text language sql as $f$
  select coalesce(string_agg(e.title, ', ' order by e.title), '') from public.he_social_match(f) m(id) join public.events e on e.id = m.id
   where e.id::text like 'cccccccc-%' $f$;

do $$
declare t text; w jsonb := jsonb_build_object('date_from', public.he_social_today() + 3, 'date_to', public.he_social_today() + 4);
begin
  -- metro grouping
  assert public.he_event_metro_slug('cccccccc-0000-4000-8000-000000000002') = 'detroit', 'Farmington Hills -> Detroit';
  assert public.he_event_metro_slug('cccccccc-0000-4000-8000-000000000003') = 'detroit', 'street-only Redford event filled from the venue -> Detroit';
  assert public.he_event_metro_slug('cccccccc-0000-4000-8000-000000000004') = 'detroit', 'Toledo -> Detroit';
  assert public.he_event_metro_slug('cccccccc-0000-4000-8000-000000000005') = 'detroit', 'Windsor ON -> Detroit';
  assert public.he_event_metro_slug('cccccccc-0000-4000-8000-000000000006') = 'detroit', 'Leamington ON -> Detroit';
  assert public.he_event_metro_slug('cccccccc-0000-4000-8000-000000000007') = 'chicago', 'Chicago stays Chicago';
  assert public.he_event_metro_slug('cccccccc-0000-4000-8000-000000000008') = 'baltimore', 'Laurel MD -> Baltimore';
  assert public.he_event_metro_slug('cccccccc-0000-4000-8000-000000000009') = 'washington-dc', 'Takoma Park MD -> Washington';
  assert public.he_event_metro_slug('cccccccc-0000-4000-8000-000000000011') = 'philadelphia', 'Upper Darby -> Philadelphia';

  -- no cities / empty list = every city (existing sets unchanged)
  t := pg_temp.titles(w);
  assert t = pg_temp.titles(w || '{"cities": []}'), 'empty cities = all cities';
  assert position('C7 Chicago' in t) > 0 and position('C1 Detroit' in t) > 0, 'all cities listed';

  t := pg_temp.titles(w || '{"cities": ["detroit"]}');
  assert t = 'C1 Detroit, C2 Farmington, C3 Redford street only, C4 Toledo, C5 Windsor, C6 Leamington', 'detroit metro: ' || t;
  t := pg_temp.titles(w || '{"cities": ["chicago", "baltimore"]}');
  assert t = 'C7 Chicago, C8 Laurel', 'OR within cities: ' || t;
  t := pg_temp.titles(w || '{"cities": ["toledo"]}');
  assert t = 'C1 Detroit, C2 Farmington, C3 Redford street only, C4 Toledo, C5 Windsor, C6 Leamington', 'suburb slug folds into its metro: ' || t;
  t := pg_temp.titles(w || '{"cities": ["washington-dc"]}');
  assert t = 'C9 Takoma Park', 'washington-dc: ' || t;

  -- options
  perform pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000013');
  assert (public.social_filter_options(w)->'cities') @> '[{"id":"detroit","name":"Detroit","count":6}]', 'detroit option count: ' || (public.social_filter_options(w)->'cities')::text;
  assert (public.social_filter_options(w)->'cities') @> '[{"id":"chicago","count":1}]', 'chicago option';
  assert (public.social_filter_options(w)->'cities'->0->>'id') = 'detroit', 'detroit listed first';
  perform pg_temp.as_user(null);
end $$;

-- weekly roundup defaults to Detroit. Build day: the Tuesday on or before today (Tuesday 10:00 Detroit),
-- or Wednesday / Thursday morning when today is later in the week.
do $$
declare lt timestamp := now() at time zone 'America/Detroit'; today date := lt::date; dow int := extract(isodow from lt);
  at timestamp; r jsonb; s public.social_sets; titles text;
begin
  if dow = 2 and lt::time >= time '09:00' then at := today + time '10:00';
  elsif dow = 3 then at := today + time '10:00';
  elsif dow = 4 then at := today + time '00:30';
  else at := (today - ((dow - 2 + 7) % 7)) + time '10:00';
  end if;
  perform pg_temp.as_user('service_role');
  delete from public.social_sets where kind = 'roundup';
  r := public.social_roundup_ensure((at::text || ' America/Detroit')::timestamptz);
  assert r->>'roundup' = 'created', 'roundup created: ' || r::text;
  select * into s from public.social_sets where id = (r->>'id')::uuid;
  assert s.filter->'cities' = '["detroit"]'::jsonb, 'roundup filter defaults to detroit: ' || s.filter::text;
  select string_agg(e.title, ', ' order by e.title) into titles from public.social_set_items i join public.events e on e.id = i.event_id where i.set_id = s.id;
  assert titles like '%C1 Detroit%' and titles like '%C4 Toledo%', 'roundup has Detroit-metro events: ' || coalesce(titles, '');
  assert titles !~ 'Chicago|Laurel|Takoma|Philly|Upper Darby', 'roundup has no non-Detroit events: ' || coalesce(titles, '');
  perform pg_temp.as_user(null);
end $$;

rollback;
do $$ begin raise warning 'ADMIN SHARE CITY FILTER PASSED'; end $$;
