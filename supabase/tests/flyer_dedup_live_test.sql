-- Live-schema scenarios (run by run_live_schema_sim.sh): the SAME engine, but public.events has the live column types (performers TEXT, no hosts/sponsors/tags columns). Synthetic data only.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values
  ('00000000-0000-4000-a000-000000000001', 'owner@example.test'),
  ('00000000-0000-4000-a000-000000000002', 'other@example.test'),
  ('00000000-0000-4000-a000-000000000003', 'admin@example.test');
insert into public.app_admins (user_id) values ('00000000-0000-4000-a000-000000000003');
insert into he_private.settings values ('fingerprint_hmac_key', 'test-key') on conflict (key) do update set value = 'test-key';

create or replace function pg_temp.as_user(r text, sub text default null) returns void language plpgsql as $f$
begin perform set_config('request.jwt.claims', json_build_object('role', r, 'sub', sub)::text, true); end $f$;
-- a flyer url in the user's folder, and a server-signed fingerprint for it
create or replace function pg_temp.url(u text, f text) returns text language sql as $f$
  select 'https://abc.supabase.co/storage/v1/object/public/flyers/u/' || u || '/' || f $f$;
create or replace function pg_temp.fp(u text, f text, sha text, ph text, w int default 1080, h int default 1350, b int default 200000) returns jsonb language sql as $f$
  select jsonb_build_object('v', 1, 'sha256', sha, 'phash', ph, 'width', w, 'height', h, 'bytes', b, 'url', pg_temp.url(u, f),
    'flyer_media_type', 'image', 'storage_paths', jsonb_build_array('u/' || u || '/' || f),
    'sig', encode(hmac(concat_ws('|', 1, sha, ph, w, h, b, pg_temp.url(u, f)), 'test-key', 'sha256'), 'hex')) $f$;
create or replace function pg_temp.ev(u text, f text, extra jsonb default '{}') returns jsonb language sql as $f$
  select jsonb_build_object('title', 'Bashment Night', 'event_date', '2026-12-19', 'venue', 'Club Test', 'venue_address', '100 Main St',
    'start_time', '21:00', 'end_time', '02:00', 'status', 'active', 'flyer_url', pg_temp.url(u, f),
    'ticket_pricing_tiers', '[{"name":"GA","price":20}]'::jsonb, 'performers', '["DJ One"]'::jsonb) || extra $f$;
create or replace function pg_temp.submit(u text, f text, sha text, ph text, extra jsonb default '{}', people jsonb default '[{"name":"DJ One","role":"entertainer"}]',
                                          choice jsonb default null, w int default 1080, h int default 1350, b int default 200000, signed boolean default true) returns jsonb language sql as $f$
  select public.submit_flyer(pg_temp.ev(u, f, extra), null, people, '[]'::jsonb,
           case when signed then pg_temp.fp(u, f, sha, ph, w, h, b) else jsonb_build_object('sha256', sha, 'flyer_media_type', 'image') end,
           jsonb_build_object('event', pg_temp.ev(u, f, extra), 'people', people), choice) $f$;
grant execute on all functions in schema pg_temp to authenticated;
create temp table r (k text primary key, v jsonb); grant all on r to authenticated;
create or replace function pg_temp.sha(c text) returns text language sql as $f$ select repeat(c, 64 / length(c)) $f$;

-- A migrated (legacy) event as it sits on the live site: lineup only in events.performers TEXT + event_people, no fingerprints, owned by the poster.
insert into public.events (id, title, venue, venue_address, event_date, start_time, end_time, promoter, performers, flyer_url, status, owner_id, legacy_id, main_page_status, inserted_via)
values ('11111111-1111-4111-8111-111111111111', 'Legacy Dancehall Night', 'Club Test', '100 Main St', '2026-12-19 00:00+00', '21:00', '02:00', 'High Energy Sound',
        'Yung D, High Energy Sound, Chike', 'https://abc.supabase.co/storage/v1/object/public/flyers/legacy.jpg', 'active', '00000000-0000-4000-a000-000000000001', 'legacy-1', 'approved', 'legacy');
insert into public.people (id, name, roles) values ('22222222-2222-4222-8222-222222222221', 'Yung D', array['entertainer']);
insert into public.event_people (event_id, person_id, role, status) values ('11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222221', 'entertainer', 'confirmed');
insert into r values ('e', to_jsonb('11111111-1111-4111-8111-111111111111'::text));

-- ── the owner posts an UPDATED flyer of that event: another picture, other title, shares a name only found in events.performers text ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
do $$
declare o text := '00000000-0000-4000-a000-000000000001'; x jsonb; e uuid := '11111111-1111-4111-8111-111111111111'; m uuid; perf text;
begin
  -- 1. candidate by a name that only the TEXT performers column has ("Chike"): found, new names merge as a promo flyer
  x := pg_temp.submit(o, 'upd1.jpg', pg_temp.sha('a1'), '0f0f0f0f0f0f0f0f',
         '{"title":"Dancehall Night Updated","performers":["Chike","DJ New"],"start_time":"21:00","age_restriction":"21+"}',
         '[{"name":"Chike","role":"entertainer"},{"name":"DJ New","role":"entertainer"},{"name":"MC Guest","role":"host"},{"name":"High Energy Sound","role":"promoter"}]');
  assert x->>'action' = 'added_promo' and (x->>'event_id')::uuid = e, '1 updated flyer attaches to the existing event: ' || x::text;
  m := (x->>'media_id')::uuid; insert into r values ('m1', to_jsonb(m::text));
  select performers into perf from public.events where id = e;
  assert perf like '%Yung D%' and perf like '%Chike%' and perf like '%DJ New%', '2 text performers keeps the old names and adds the new one: ' || perf;
  assert (select count(*) from public.event_media where event_id = e and status = 'approved' and is_flyer) = 1, '3 event_media row inserted';
  assert exists (select 1 from public.event_people ep join public.people p on p.id = ep.person_id where ep.event_id = e and p.name = 'DJ New' and ep.source_media_id = m), '4 DJ New linked with provenance';
  assert exists (select 1 from public.event_people ep join public.people p on p.id = ep.person_id where ep.event_id = e and ep.role = 'host' and p.name = 'MC Guest'), '5 host linked via event_people even without an events.hosts column';
  -- 2. the same info again: nothing new (so the text column is READ correctly, not re-added every time)
  x := pg_temp.submit(o, 'upd2.jpg', pg_temp.sha('a2'), 'aaaaaaaaaaaaaaaa',
         '{"title":"Dancehall Night Updated","performers":["Chike","DJ New"],"age_restriction":"21+"}',
         '[{"name":"Chike","role":"entertainer"},{"name":"DJ New","role":"entertainer"},{"name":"MC Guest","role":"host"}]');
  assert x->>'action' = 'nothing_new', '6 repeat = nothing new: ' || x::text;
  -- 3. exact same file again: duplicate
  x := pg_temp.submit(o, 'upd1-copy.jpg', pg_temp.sha('a1'), '0f0f0f0f0f0f0f0f', '{"performers":["Chike"]}', '[{"name":"Chike","role":"entertainer"}]');
  assert x->>'action' = 'duplicate' and x->'flyer'->>'kind' = 'promo', '7 same file = duplicate: ' || x::text;
  -- 4. a corrected version of that promo flyer (same picture, new time): ask, replace the promo flyer
  x := pg_temp.submit(o, 'upd1-v2.jpg', pg_temp.sha('a3'), '0f0f0f0f0f0f0f0e', '{"start_time":"22:00"}', '[{"name":"Chike","role":"entertainer"}]');
  assert x->>'action' = 'ask' and x->>'kind' = 'updated_version', '8 updated version asks: ' || x::text;
  x := pg_temp.submit(o, 'upd1-v2.jpg', pg_temp.sha('a3'), '0f0f0f0f0f0f0f0e', '{"start_time":"22:00"}', '[{"name":"Chike","role":"entertainer"}]',
         jsonb_build_object('action', 'replace_flyer', 'event_id', e, 'media_id', m));
  assert x->>'action' = 'replaced_flyer', '9 replaced: ' || x::text;
  assert (select url from public.event_media where id = m) like '%upd1-v2.jpg', '10 promo url replaced';
  -- 5. a different picture that moves the start time: ask material, owner picks replace main flyer
  x := pg_temp.submit(o, 'late.jpg', pg_temp.sha('d1'), '5555555555555555', '{"start_time":"23:00"}', '[{"name":"Yung D","role":"entertainer"}]');
  assert x->>'action' = 'ask' and x->>'kind' = 'material', '11 material change asks: ' || x::text;
  x := pg_temp.submit(o, 'late.jpg', pg_temp.sha('d1'), '5555555555555555', '{"start_time":"23:00"}', '[{"name":"Yung D","role":"entertainer"}]',
         jsonb_build_object('action', 'replace_primary', 'event_id', e));
  assert x->>'action' = 'replaced' and (select left(start_time, 5) = '23:00' and flyer_url like '%/late.jpg' from public.events where id = e), '12 main flyer replaced + time: ' || x::text;
  -- 6. removing the promo flyer takes back only what it added (text column edited in place, same text format)
  perform public.remove_event_media(m);
  select performers into perf from public.events where id = e;
  assert perf like '%Yung D%' and perf like '%Chike%' and perf not like '%DJ New%', '13 DJ New removed from the text column, legacy names kept: ' || perf;
  assert not exists (select 1 from public.event_people ep join public.people p on p.id = ep.person_id where ep.event_id = e and p.name in ('DJ New', 'MC Guest')), '14 unlinked';
end $$;
reset role;

-- ── prices: an updated flyer that prints no prices never overwrites real prices and never adds a default tier ──
insert into public.events (id, title, venue, venue_address, event_date, start_time, performers, ticket_pricing_tiers, status, owner_id, legacy_id, main_page_status, inserted_via)
values ('44444444-4444-4444-8444-444444444444', 'Priced Night', 'Club Test', '100 Main St', '2026-12-26 00:00+00', '21:00', 'Zed One',
        '[{"label":"Door","price":10}]', 'active', '00000000-0000-4000-a000-000000000001', 'legacy-2', 'approved', 'legacy');
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
do $$
declare o text := '00000000-0000-4000-a000-000000000001'; e uuid := '44444444-4444-4444-8444-444444444444'; x jsonb; t jsonb;
begin
  x := pg_temp.submit(o, 'p1.jpg', pg_temp.sha('b1'), '1010101010101010', '{"title":"Priced Night v2","event_date":"2026-12-26","ticket_pricing_tiers":null,"performers":["Zed One","Zed Two"]}',
         '[{"name":"Zed One","role":"entertainer"},{"name":"Zed Two","role":"entertainer"}]');
  assert x->>'action' = 'added_promo' and (x->>'event_id')::uuid = e, 'p1 flyer with no prices attaches: ' || x::text;
  x := pg_temp.submit(o, 'p2.jpg', pg_temp.sha('b2'), '2020202020202020', '{"title":"Priced Night v3","event_date":"2026-12-26","ticket_pricing_tiers":[{"name":"General Admission","price":null}],"performers":["Zed One","Zed Three"]}',
         '[{"name":"Zed One","role":"entertainer"},{"name":"Zed Three","role":"entertainer"}]');
  assert x->>'action' = 'added_promo', 'p2 flyer with an unpriced tier attaches: ' || x::text;
  assert not (x->'diff'->'material' @> '[{"field":"ticket_pricing_tiers"}]') and not (x->'diff'->'additive' @> '[{"field":"ticket_pricing_tiers"}]'), 'no price change in the diff: ' || x::text;
  select ticket_pricing_tiers into t from public.events where id = e;
  assert t = '[{"label":"Door","price":10}]'::jsonb, 'real prices untouched, no General Admission added: ' || t::text;
  -- a brand-new event with no printed prices is saved with no tiers at all
  x := pg_temp.submit(o, 'p3.jpg', pg_temp.sha('b3'), '3030303030303030', '{"title":"No Price Night","event_date":"2027-03-06","ticket_pricing_tiers":null,"performers":["Q R"]}', '[{"name":"Q R","role":"entertainer"}]');
  assert x->>'action' = 'created', 'p3: ' || x::text;
  assert (select ticket_pricing_tiers is null from public.events where id = (x->>'event_id')::uuid), 'no tiers invented on a new event';
end $$;
reset role;

-- ── a non-owner adds a flyer with a new DJ + tags: pending, owner approves, text column updated ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000002'); set local role authenticated;
do $$
declare u text := '00000000-0000-4000-a000-000000000002'; e uuid := '11111111-1111-4111-8111-111111111111'; x jsonb;
begin
  x := pg_temp.submit(u, 'guest.jpg', pg_temp.sha('e1'), '3333333333333333', '{"title":"Guest cut","performers":["Chike","DJ Guest"],"genre_tags":["dancehall"],"ig_tags":["#hes"],"sponsors":["Acme"]}',
         '[{"name":"Chike","role":"entertainer"},{"name":"DJ Guest","role":"entertainer"}]');
  assert x->>'action' = 'pending' and (x->>'event_id')::uuid = e, '15 non-owner -> pending: ' || x::text;
  insert into r values ('pend', x->'media_id');
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
do $$
declare e uuid := '11111111-1111-4111-8111-111111111111'; p uuid := (select (v #>> '{}')::uuid from r where k = 'pend'); x jsonb; perf text;
begin
  assert (select count(*) from public.list_pending_media()) = 1, '16 owner queue';
  x := public.review_event_media(p, true);
  assert x->>'status' = 'approved', '17 approved: ' || x::text;
  select performers into perf from public.events where id = e;
  assert perf like '%DJ Guest%' and perf like '%Yung D%', '18 approved merge reached the text column: ' || perf;
  perform public.remove_event_media(p);
  select performers into perf from public.events where id = e;
  assert perf not like '%DJ Guest%' and perf like '%Chike%', '19 undo: ' || perf;
end $$;
reset role;

-- ── a brand-new event posted through the same path (performers arrive as a list, are stored in the live TEXT column) ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
do $$
declare o text := '00000000-0000-4000-a000-000000000001'; x jsonb; e uuid;
begin
  x := pg_temp.submit(o, 'new.jpg', pg_temp.sha('f1'), '1212121212121212', '{"title":"Brand New","event_date":"2027-02-06","performers":["A B","C D"]}', '[{"name":"A B","role":"entertainer"},{"name":"C D","role":"entertainer"}]');
  assert x->>'action' = 'created', '20 created: ' || x::text; e := (x->>'event_id')::uuid;
  assert (select count(*) from public.event_people where event_id = e and role = 'entertainer') = 2, '21 lineup linked';
  insert into r values ('perf_new', to_jsonb((select performers from public.events where id = e)));
end $$;
reset role;
select 'LIVE-SCHEMA FLYER TESTS PASSED';
rollback;
