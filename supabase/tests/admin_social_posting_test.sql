-- Admin social posting (run by run_admin_social_posting.sh on the live-like schema). Synthetic users / events only.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values
  ('00000000-0000-4000-a000-000000000011', 'member@example.test'),
  ('00000000-0000-4000-a000-000000000012', 'promoter@example.test'),
  ('00000000-0000-4000-a000-000000000013', 'admin@example.test');
insert into public.app_admins (user_id) values ('00000000-0000-4000-a000-000000000013');

create or replace function pg_temp.as_user(r text, sub text default null) returns void language plpgsql as $f$
begin perform set_config('request.jwt.claims', case when r is null then '' else json_build_object('role', r, 'sub', sub)::text end, true); end $f$;
create or replace function pg_temp.denied(sql text) returns boolean language plpgsql as $f$
begin execute sql; return false; exception when insufficient_privilege then return true; when others then
  return sqlerrm ~* '(permission denied|admins only)'; end $f$;
create or replace function pg_temp.errs(sql text) returns text language plpgsql as $f$
begin execute sql; return null; exception when others then return sqlerrm; end $f$;
create or replace function pg_temp.d(n int) returns timestamptz language sql as $f$
  select ((public.he_social_today() + n)::text || 'T00:00:00Z')::timestamptz $f$;
grant execute on function pg_temp.denied(text), pg_temp.errs(text), pg_temp.d(int) to anon, authenticated, service_role;
create temp table td as select public.he_social_today() t; grant select on td to anon, authenticated, service_role;
create temp table ids (k text primary key, v uuid); grant all on ids to anon, authenticated, service_role;

-- venues, people (promoter user is linked to a promoter profile), events
insert into public.venues (id, name, city) values
  ('dddddddd-0000-4000-8000-000000000001', 'Club Alpha', 'Detroit'),
  ('dddddddd-0000-4000-8000-000000000002', 'Hall Beta', 'Southfield');
insert into public.people (id, name, roles, auth_user_id) values
  ('bbbbbbbb-0000-4000-8000-000000000101', 'Promo One', array['promoter'], '00000000-0000-4000-a000-000000000012'),
  ('bbbbbbbb-0000-4000-8000-000000000102', 'Promo Two', array['promoter'], null),
  ('bbbbbbbb-0000-4000-8000-000000000201', 'DJ Red', array['entertainer'], null),
  ('bbbbbbbb-0000-4000-8000-000000000202', 'DJ Blue', array['entertainer'], null);
-- e1 Alpha +3 (P1, Red)  e2 Alpha +4 (P2, Blue)  e3 Beta +4 (P1, Red, Blue)  e4 Beta +20 (none)  e5 Alpha -3 (past, Red)
-- e6 Alpha +5 hidden  e7 Alpha +5 cancelled  e8 Alpha +5 no flyer
insert into public.events (id, title, venue, venue_id, event_date, start_time, flyer_url, status, performers, is_hidden) values
  ('eeeeeeee-0000-4000-8000-000000000001', 'Alpha Friday', 'Club Alpha', 'dddddddd-0000-4000-8000-000000000001', pg_temp.d(3), '21:00', 'https://pub-x.r2.dev/u/a.jpg', 'active', 'DJ Red', false),
  ('eeeeeeee-0000-4000-8000-000000000002', 'Alpha Saturday', 'Club Alpha', 'dddddddd-0000-4000-8000-000000000001', pg_temp.d(4), '22:00', 'https://pub-x.r2.dev/u/b.jpg', 'active', 'DJ Blue', false),
  ('eeeeeeee-0000-4000-8000-000000000003', 'Beta Saturday', 'Hall Beta', 'dddddddd-0000-4000-8000-000000000002', pg_temp.d(4), '20:00', '/storage/flyers/c.jpg', null, 'DJ Red, DJ Blue', false),
  ('eeeeeeee-0000-4000-8000-000000000004', 'Beta Later', 'Hall Beta', 'dddddddd-0000-4000-8000-000000000002', pg_temp.d(20), null, '/storage/flyers/d.jpg', 'active', null, false),
  ('eeeeeeee-0000-4000-8000-000000000005', 'Alpha Past', 'Club Alpha', 'dddddddd-0000-4000-8000-000000000001', pg_temp.d(-3), '21:00', '/storage/flyers/e.jpg', 'active', 'DJ Red', false),
  ('eeeeeeee-0000-4000-8000-000000000006', 'Alpha Hidden', 'Club Alpha', 'dddddddd-0000-4000-8000-000000000001', pg_temp.d(5), null, '/storage/flyers/f.jpg', 'active', null, true),
  ('eeeeeeee-0000-4000-8000-000000000007', 'Alpha Cancelled', 'Club Alpha', 'dddddddd-0000-4000-8000-000000000001', pg_temp.d(5), null, '/storage/flyers/g.jpg', 'cancelled', null, false),
  ('eeeeeeee-0000-4000-8000-000000000008', 'Alpha No Flyer', 'Club Alpha', 'dddddddd-0000-4000-8000-000000000001', pg_temp.d(5), null, null, 'active', null, false);
insert into public.event_people (event_id, person_id, role, status, billing_order, raw_name) values
  ('eeeeeeee-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000101', 'promoter', 'confirmed', 1, 'PROMO ONE'),
  ('eeeeeeee-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000201', 'entertainer', 'confirmed', 1, 'Dj Red'),
  ('eeeeeeee-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-000000000102', 'promoter', 'confirmed', 1, null),
  ('eeeeeeee-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-000000000202', 'entertainer', 'confirmed', 1, null),
  ('eeeeeeee-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000101', 'promoter', 'confirmed', 1, null),
  ('eeeeeeee-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000201', 'entertainer', 'confirmed', 1, null),
  ('eeeeeeee-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000202', 'entertainer', 'confirmed', 2, null),
  ('eeeeeeee-0000-4000-8000-000000000005', 'bbbbbbbb-0000-4000-8000-000000000201', 'entertainer', 'confirmed', 1, null),
  ('eeeeeeee-0000-4000-8000-000000000004', 'bbbbbbbb-0000-4000-8000-000000000202', 'entertainer', 'pending', 1, null);

-- ── A: access. member, promoter (linked to a promoter profile) and anon are denied everything ──
create temp table probes (sql text); grant select on probes to anon, authenticated, service_role;
insert into probes values
  ($q$select public.social_filter_options('{}')$q$), ($q$select public.social_search_events('{}')$q$),
  ($q$select public.social_event_cards(array['eeeeeeee-0000-4000-8000-000000000001']::uuid[])$q$),
  ($q$select public.social_create_set('x', array['eeeeeeee-0000-4000-8000-000000000001']::uuid[])$q$),
  ($q$select public.social_get_set(gen_random_uuid())$q$), ($q$select public.social_list_sets()$q$),
  ($q$select public.social_update_set(gen_random_uuid())$q$), ($q$select public.social_reorder_set(gen_random_uuid(), '{}')$q$),
  ($q$select public.social_schedule(gen_random_uuid(), array['facebook'], now() + interval '1 day')$q$),
  ($q$select public.social_cancel_schedule(gen_random_uuid())$q$), ($q$select public.social_roundup_get()$q$),
  ($q$select public.social_roundup_approve(gen_random_uuid(), array['facebook'], 'now')$q$),
  ($q$select public.social_post_status(gen_random_uuid())$q$),
  ($q$select public.social_post_begin(gen_random_uuid())$q$), ($q$select public.social_posts_claim_due()$q$),
  ($q$select public.social_post_finish(gen_random_uuid(), true)$q$), ($q$select public.social_roundup_ensure()$q$),
  ($q$select public.social_posts_mark_stuck()$q$),
  ($q$insert into public.social_sets (name) values ('x')$q$), ($q$insert into public.social_posts (set_id, platform, kind, idempotency_key) values (gen_random_uuid(), 'facebook', 'photo', 'k')$q$);
do $$ declare who text; p record; begin
  foreach who in array array['anon', '00000000-0000-4000-a000-000000000011', '00000000-0000-4000-a000-000000000012'] loop
    if who = 'anon' then perform pg_temp.as_user('anon'); execute 'set local role anon';
    else perform pg_temp.as_user('authenticated', who); execute 'set local role authenticated'; end if;
    for p in select sql from probes loop
      assert pg_temp.denied(p.sql), format('%s must be denied: %s', who, p.sql);
    end loop;
    execute 'reset role';
  end loop;
end $$;
-- the admin may call the admin RPCs but NOT the service ones (those are the Vercel function's)
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000013'); set local role authenticated;
do $$ begin
  assert not pg_temp.denied($q$select public.social_filter_options('{}')$q$), 'admin allowed';
  assert pg_temp.denied($q$select public.social_post_begin(gen_random_uuid())$q$), 'admin cannot call post_begin directly';
  assert pg_temp.denied($q$select public.social_posts_claim_due()$q$), 'admin cannot claim';
  assert pg_temp.denied($q$select public.social_post_finish(gen_random_uuid(), true)$q$), 'admin cannot finish';
  assert pg_temp.denied($q$select public.social_roundup_ensure()$q$), 'admin cannot run the cron RPC';
  assert pg_temp.denied($q$insert into public.social_sets (name) values ('x')$q$), 'admin cannot write tables directly';
end $$;

-- ── B: filters combine (AND across, OR within), defaults and exclusions ──
create or replace function pg_temp.titles(f jsonb) returns text language sql as $f$
  select coalesce(string_agg(c->>'title', ',' order by n), '') from jsonb_array_elements(public.social_search_events(f)) with ordinality x(c, n) $f$;
create or replace function pg_temp.opt(f jsonb, k text, nm text) returns int language sql as $f$
  select (o->>'count')::int from jsonb_array_elements(public.social_filter_options(f)->k) o where o->>'name' = nm $f$;
do $$
declare
  alpha text := 'dddddddd-0000-4000-8000-000000000001'; beta text := 'dddddddd-0000-4000-8000-000000000002';
  p1 text := 'bbbbbbbb-0000-4000-8000-000000000101'; red text := 'bbbbbbbb-0000-4000-8000-000000000201'; blue text := 'bbbbbbbb-0000-4000-8000-000000000202';
  c jsonb;
begin
  -- default: today onward; hidden / cancelled / no flyer / past are out
  assert pg_temp.titles('{}') = 'Alpha Friday,Beta Saturday,Alpha Saturday,Beta Later', 'default list: ' || pg_temp.titles('{}');
  assert pg_temp.titles(jsonb_build_object('venue_ids', jsonb_build_array(alpha))) = 'Alpha Friday,Alpha Saturday', 'venue';
  assert pg_temp.titles(jsonb_build_object('dj_ids', jsonb_build_array(red))) = 'Alpha Friday,Beta Saturday', 'dj';
  assert pg_temp.titles(jsonb_build_object('dj_ids', jsonb_build_array(red, blue))) = 'Alpha Friday,Beta Saturday,Alpha Saturday', 'two djs = OR (pending lineup row on Beta Later ignored)';
  assert pg_temp.titles(jsonb_build_object('venue_ids', jsonb_build_array(beta), 'dj_ids', jsonb_build_array(red))) = 'Beta Saturday', 'venue AND dj';
  assert pg_temp.titles(jsonb_build_object('venue_ids', jsonb_build_array(alpha), 'promoter_ids', jsonb_build_array(p1), 'dj_ids', jsonb_build_array(blue))) = '', 'three filters AND -> none';
  assert pg_temp.titles(jsonb_build_object('promoter_ids', jsonb_build_array(p1), 'dj_ids', jsonb_build_array(blue))) = 'Beta Saturday', 'promoter AND dj';
  assert pg_temp.titles(jsonb_build_object('date_from', (select t from td) + 4, 'date_to', (select t from td) + 4)) = 'Beta Saturday,Alpha Saturday', 'one day (start time order)';
  assert pg_temp.titles(jsonb_build_object('date_from', (select t from td) - 5, 'dj_ids', jsonb_build_array(red))) = 'Alpha Past,Alpha Friday,Beta Saturday', 'explicit past date_from';
  assert pg_temp.errs(format($q$select public.social_search_events('{"date_from":"%s","date_to":"%s"}')$q$, (select t from td) + 5, (select t from td))) ~ '^validation: date_from is after', 'date order';
  assert pg_temp.errs($q$select public.social_search_events('{"venue_ids":["nope"]}')$q$) ~ '^validation:', 'bad id';
  assert pg_temp.errs($q$select public.social_search_events('{"date_from":"2026-02-30"}')$q$) ~ '^validation:', 'bad date';
  -- facets: counts on one dimension follow the other filters
  assert pg_temp.opt('{}', 'venues', 'Club Alpha') = 2 and pg_temp.opt('{}', 'venues', 'Hall Beta') = 2, 'venue counts';
  assert pg_temp.opt(jsonb_build_object('dj_ids', jsonb_build_array(red)), 'venues', 'Hall Beta') = 1, 'venue count follows the dj filter';
  assert pg_temp.opt(jsonb_build_object('venue_ids', jsonb_build_array(alpha)), 'venues', 'Hall Beta') = 2, 'own dimension ignores its own selection';
  assert pg_temp.opt(jsonb_build_object('venue_ids', jsonb_build_array(alpha)), 'djs', 'DJ Blue') = 1, 'dj count follows the venue filter';
  assert pg_temp.opt(jsonb_build_object('venue_ids', jsonb_build_array(alpha)), 'promoters', 'Promo One') = 1, 'promoter count';
  assert (public.social_filter_options(jsonb_build_object('venue_ids', jsonb_build_array(beta)))->'promoters') @> '[{"name":"Promo One","count":1}]', 'zero-count options omitted';
  assert not (public.social_filter_options(jsonb_build_object('venue_ids', jsonb_build_array(beta)))->'promoters') @> '[{"name":"Promo Two"}]', 'Promo Two omitted for Beta';
  -- cards: flyer spelling wins, venue city joined
  c := public.social_event_cards(array['eeeeeeee-0000-4000-8000-000000000001']::uuid[])->0;
  assert c->'entertainers'->0->>'name' = 'Dj Red' and c->'promoters'->0->>'name' = 'PROMO ONE' and c->>'city' = 'Detroit', 'card: ' || c;
  assert c->>'event_date' = ((select t from td) + 3)::text and (c->>'shareable')::boolean, 'card date + shareable';
  assert not (public.social_event_cards(array['eeeeeeee-0000-4000-8000-000000000007']::uuid[])->0->>'shareable')::boolean, 'cancelled not shareable';
end $$;

-- ── C: sets: validation, create, reorder, update ──
do $$ declare r jsonb; sid uuid; begin
  assert pg_temp.errs($q$select public.social_create_set('', array['eeeeeeee-0000-4000-8000-000000000001']::uuid[])$q$) ~ '^validation: give', 'name required';
  assert pg_temp.errs($q$select public.social_create_set('x', '{}')$q$) ~ '^validation: pick at least', 'empty';
  assert pg_temp.errs($q$select public.social_create_set('x', array['eeeeeeee-0000-4000-8000-000000000001','eeeeeeee-0000-4000-8000-000000000001']::uuid[])$q$) ~ 'listed twice', 'dupe';
  assert pg_temp.errs($q$select public.social_create_set('x', array['eeeeeeee-0000-4000-8000-000000000006']::uuid[])$q$) ~ '^event_not_shareable', 'hidden';
  assert pg_temp.errs($q$select public.social_create_set('x', array['eeeeeeee-0000-4000-8000-000000000007']::uuid[])$q$) ~ '^event_not_shareable', 'cancelled';
  assert pg_temp.errs($q$select public.social_create_set('x', array['eeeeeeee-0000-4000-8000-000000000008']::uuid[])$q$) ~ '^no_flyer', 'no flyer';
  assert pg_temp.errs($q$select public.social_create_set('x', array(select gen_random_uuid() from generate_series(1, 11)))$q$) ~ 'at most 10', 'cap 10';
  r := public.social_create_set('Weekend', array['eeeeeeee-0000-4000-8000-000000000001','eeeeeeee-0000-4000-8000-000000000002','eeeeeeee-0000-4000-8000-000000000003']::uuid[],
                                '{"venue_ids":[]}');
  sid := (r->>'id')::uuid; insert into ids values ('set', sid);
  r := public.social_get_set(sid);
  assert r->>'status' = 'draft' and (r->>'caption_is_auto')::boolean and not (r->>'caption_edited')::boolean and not (r->>'include_hashtags')::boolean, 'draft, auto caption, hashtags off';
  assert (select string_agg(i->>'event_id', ',' order by (i->>'sort_order')::int) from jsonb_array_elements(r->'items') i)
       = 'eeeeeeee-0000-4000-8000-000000000001,eeeeeeee-0000-4000-8000-000000000002,eeeeeeee-0000-4000-8000-000000000003', 'order kept';
  r := public.social_reorder_set(sid, array['eeeeeeee-0000-4000-8000-000000000003','eeeeeeee-0000-4000-8000-000000000001','eeeeeeee-0000-4000-8000-000000000002']::uuid[]);
  assert r->'items'->0->>'event_id' = 'eeeeeeee-0000-4000-8000-000000000003' and r->'items'->2->>'event_id' = 'eeeeeeee-0000-4000-8000-000000000002', 'reordered';
  assert (r->>'caption_is_auto')::boolean and not (r->>'caption_edited')::boolean and r->>'caption' is null, 'reorder of an auto caption keeps it auto (new order is used at post / caption time)';
  assert pg_temp.errs(format($q$select public.social_reorder_set('%s', array['eeeeeeee-0000-4000-8000-000000000001']::uuid[])$q$, sid)) ~ '^validation: send exactly', 'reorder must hold every member';
  assert pg_temp.errs(format($q$select public.social_reorder_set('%s', array['eeeeeeee-0000-4000-8000-000000000001','eeeeeeee-0000-4000-8000-000000000002','eeeeeeee-0000-4000-8000-000000000004']::uuid[])$q$, sid)) ~ '^validation:', 'reorder cannot swap in another event';
  r := public.social_update_set(sid, p_caption => 'Hand-written');
  assert r->>'caption' = 'Hand-written' and not (r->>'caption_is_auto')::boolean and (r->>'caption_edited')::boolean, 'override';
  r := public.social_reorder_set(sid, array['eeeeeeee-0000-4000-8000-000000000001','eeeeeeee-0000-4000-8000-000000000003','eeeeeeee-0000-4000-8000-000000000002']::uuid[]);
  assert r->>'caption' = 'Hand-written' and (r->>'caption_edited')::boolean, 'hand-edited caption is left alone on reorder';
  r := public.social_update_set(sid, p_caption_auto => true);
  assert (r->>'caption_is_auto')::boolean and not (r->>'caption_edited')::boolean and r->>'caption' is null, 'back to auto';
  r := public.social_reorder_set(sid, array['eeeeeeee-0000-4000-8000-000000000003','eeeeeeee-0000-4000-8000-000000000001','eeeeeeee-0000-4000-8000-000000000002']::uuid[]);
  assert r->'items'->0->>'event_id' = 'eeeeeeee-0000-4000-8000-000000000003' and (r->>'caption_is_auto')::boolean, 'restored order, still auto';
  assert (public.social_list_sets('manual')->>'total')::int = 1, 'list';
  assert pg_temp.errs($q$select public.social_list_sets('bogus')$q$) ~ '^validation', 'list kind';
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.admin_audit_log where action like 'social\_%' and actor = '00000000-0000-4000-a000-000000000013') >= 4, 'admin set actions audited';
end $$;

-- ── D: scheduling never double-posts ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000013'); set local role authenticated;
do $$ declare sid uuid := (select v from ids where k = 'set'); r jsonb; begin
  assert pg_temp.errs(format($q$select public.social_schedule('%s', array['facebook'], now() - interval '1 minute')$q$, sid)) ~ '^validation: pick a time', 'future only';
  assert pg_temp.errs(format($q$select public.social_schedule('%s', array['myspace'], now() + interval '1 day')$q$, sid)) ~ '^validation: unknown platform', 'platforms';
  r := public.social_schedule(sid, array['instagram','facebook'], now() + interval '1 day');
  assert jsonb_array_length(r->'posts') = 2 and r->'set'->>'status' = 'scheduled', 'two scheduled rows: ' || r;
  assert (select string_agg(p->>'kind', ',' order by p->>'platform') from jsonb_array_elements(r->'posts') p) = 'album,carousel', 'kinds: FB album, IG carousel';
  assert (r->'posts'->0->>'idempotency_key') ~ (sid::text || ':(facebook|instagram):(album|carousel):\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$'), 'key shape';
  assert pg_temp.errs(format($q$select public.social_schedule('%s', array['facebook'], now() + interval '2 days')$q$, sid)) ~ '^conflict: already scheduled', 'second schedule refused';
  assert pg_temp.errs(format($q$select public.social_reorder_set('%s', array['eeeeeeee-0000-4000-8000-000000000001','eeeeeeee-0000-4000-8000-000000000002','eeeeeeee-0000-4000-8000-000000000003']::uuid[])$q$, sid)) ~ '^conflict', 'scheduled set cannot be reordered';
end $$;
reset role;
-- service role: a post-now while a LATER schedule exists is refused; the DB index refuses a second live row
select pg_temp.as_user('service_role'); set local role service_role;
do $$ declare sid uuid := (select v from ids where k = 'set'); begin
  assert pg_temp.errs(format($q$select public.social_post_begin('%s', array['facebook'])$q$, sid)) ~ '^conflict: facebook already has a scheduled post', 'post-now vs later schedule';
end $$;
reset role;
do $$ declare sid uuid := (select v from ids where k = 'set'); begin
  begin
    insert into public.social_posts (set_id, platform, kind, status, idempotency_key) values (sid, 'facebook', 'album', 'posted', 'manual-dupe');
    assert false, 'second live row must be refused';
  exception when unique_violation then null; end;
  -- make the schedule due
  update public.social_posts set scheduled_for = now() - interval '1 minute' where set_id = sid;
end $$;
select pg_temp.as_user('service_role'); set local role service_role;
do $$ declare sid uuid := (select v from ids where k = 'set'); c jsonb; c2 jsonb; fb uuid; ig uuid; r jsonb; begin
  c := public.social_posts_claim_due(5);
  assert jsonb_array_length(c) = 2, 'both due rows claimed: ' || c;
  assert (select bool_and(x->'post'->>'status' = 'posting') from jsonb_array_elements(c) x), 'claimed = posting';
  assert jsonb_array_length(c->0->'events') = 3 and c->0->'events'->0->>'id' = 'eeeeeeee-0000-4000-8000-000000000003', 'events in set order';
  c2 := public.social_posts_claim_due(5);
  assert jsonb_array_length(c2) = 0, 'a second tick claims nothing (no double post)';
  assert pg_temp.errs(format($q$select public.social_post_begin('%s', array['facebook'])$q$, sid)) ~ '^conflict: facebook already has a posting post', 'post-now during posting refused';
  select (x->'post'->>'id')::uuid into fb from jsonb_array_elements(c) x where x->'post'->>'platform' = 'facebook';
  select (x->'post'->>'id')::uuid into ig from jsonb_array_elements(c) x where x->'post'->>'platform' = 'instagram';
  r := public.social_post_finish(fb, true, '123_456', 'https://www.facebook.com/123/posts/456', null, 'cap');
  assert r->>'set_status' = 'posting', 'still posting while IG is in flight';
  assert pg_temp.errs(format($q$select public.social_post_finish('%s', true)$q$, fb)) ~ '^conflict', 'finish twice refused';
  r := public.social_post_finish(ig, true, '1789', 'https://www.instagram.com/p/x/');
  assert r->>'set_status' = 'posted', 'both posted -> set posted';
  assert pg_temp.errs(format($q$select public.social_post_begin('%s')$q$, sid)) ~ '^conflict: this set was already posted', 'posted set cannot post again';
end $$;
reset role;
do $$ declare sid uuid := (select v from ids where k = 'set'); begin
  assert (select count(*) from public.social_posts where set_id = sid and status = 'posted') = 2, 'exactly two posts';
  assert (select caption from public.social_posts where set_id = sid and platform = 'facebook') = 'cap', 'caption snapshot stored';
end $$;

-- ── E: post now, failure and retry (new key), idempotent conflict ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000013'); set local role authenticated;
do $$ declare r jsonb; begin
  r := public.social_create_set('Solo', array['eeeeeeee-0000-4000-8000-000000000004']::uuid[]);
  insert into ids values ('solo', (r->>'id')::uuid);
end $$;
reset role;
select pg_temp.as_user('service_role'); set local role service_role;
do $$ declare sid uuid := (select v from ids where k = 'solo'); r jsonb; pid uuid; begin
  assert pg_temp.errs(format($q$select public.social_post_begin('%s')$q$, sid)) ~ '^validation: pick facebook', 'platforms needed when the set has none';
  r := public.social_post_begin(sid, array['instagram'], '00000000-0000-4000-a000-000000000013');
  assert r->'posts'->0->>'kind' = 'photo' and r->'posts'->0->>'idempotency_key' = sid || ':instagram:photo:now', 'single image = photo, key :now';
  assert pg_temp.errs(format($q$select public.social_post_begin('%s', array['instagram'])$q$, sid)) ~ '^conflict', 'double click refused';
  pid := (r->'posts'->0->>'id')::uuid;
  r := public.social_post_finish(pid, false, null, null, 'meta_error: boom');
  assert r->>'set_status' = 'failed', 'failed';
  r := public.social_post_begin(sid, array['instagram'], '00000000-0000-4000-a000-000000000013');
  assert r->'posts'->0->>'idempotency_key' = sid || ':instagram:photo:now-2', 'retry gets a new key';
  r := public.social_post_finish((r->'posts'->0->>'id')::uuid, true, '1', 'https://www.instagram.com/p/y/');
  assert r->>'set_status' = 'posted', 'retry posted -> set posted (the failed row does not count)';
end $$;
reset role;
do $$ begin
  assert exists (select 1 from public.admin_audit_log where action = 'social_post' and actor = '00000000-0000-4000-a000-000000000013'), 'post audited with the admin as actor';
end $$;

-- ── F: content drift forces review; stuck rows fail instead of re-posting ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000013'); set local role authenticated;
do $$ declare r jsonb; begin
  r := public.social_create_set('Drift', array['eeeeeeee-0000-4000-8000-000000000001','eeeeeeee-0000-4000-8000-000000000002']::uuid[]);
  insert into ids values ('drift', (r->>'id')::uuid);
  perform public.social_schedule((r->>'id')::uuid, array['facebook'], now() + interval '1 hour');
end $$;
reset role;
do $$ declare sid uuid := (select v from ids where k = 'drift'); begin
  update public.events set title = 'Alpha Friday (new flyer)' where id = 'eeeeeeee-0000-4000-8000-000000000001';
  update public.social_posts set scheduled_for = now() - interval '1 minute' where set_id = sid;
end $$;
select pg_temp.as_user('service_role'); set local role service_role;
do $$ declare c jsonb; begin
  c := public.social_posts_claim_due(5);
  assert jsonb_array_length(c) = 0, 'drifted set not claimed';
end $$;
reset role;
do $$ declare sid uuid := (select v from ids where k = 'drift'); begin
  assert (select status || '|' || left(error, 12) from public.social_posts where set_id = sid) = 'failed|needs_review', 'row failed with needs_review';
  assert (select needs_review from public.social_sets where id = sid), 'set flagged';
  assert exists (select 1 from public.notifications where user_id = '00000000-0000-4000-a000-000000000013' and kind = 'social_needs_review'), 'admin told';
end $$;
select pg_temp.as_user('service_role'); set local role service_role;
do $$ declare sid uuid := (select v from ids where k = 'drift'); begin
  assert pg_temp.errs(format($q$select public.social_post_begin('%s', array['facebook'])$q$, sid)) ~ '^needs_review', 'post-now blocked until reviewed';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000013'); set local role authenticated;
do $$ declare sid uuid := (select v from ids where k = 'drift'); r jsonb; begin
  r := public.social_update_set(sid);
  assert not (r->>'needs_review')::boolean, 'saving again clears the review';
end $$;
reset role;
select pg_temp.as_user('service_role'); set local role service_role;
do $$ declare sid uuid := (select v from ids where k = 'drift'); r jsonb; n int; begin
  r := public.social_post_begin(sid, array['facebook']);
  assert r->'posts'->0->>'status' = 'posting', 'post-now after review';
  n := public.social_posts_mark_stuck(15);
  assert n = 0, 'fresh claim not stuck';
end $$;
reset role;
do $$ declare sid uuid := (select v from ids where k = 'drift'); n int; begin
  update public.social_posts set claimed_at = now() - interval '1 hour' where set_id = sid and status = 'posting';
  perform pg_temp.as_user('service_role');
  n := public.social_posts_mark_stuck(15);
  assert n = 1, 'stuck row failed';
  assert (select error from public.social_posts where set_id = sid and status = 'failed' order by created_at desc limit 1) ~ '^interrupted', 'stuck note';
  assert (select status from public.social_sets where id = sid) = 'failed', 'set failed';
end $$;

-- ── G: Tuesday roundup ──
do $$
declare
  today date := public.he_social_today();
  tue date := today + ((2 - extract(isodow from today)::int + 7) % 7) + 7;   -- a Tuesday 1-2 weeks out
  thu date := tue + 2; r jsonb; sid uuid; g jsonb;
begin
  perform pg_temp.as_user(null);
  insert into public.events (id, title, venue, venue_id, event_date, start_time, flyer_url, status) values
    ('eeeeeeee-0000-4000-8000-000000000101', 'Wed Before', 'Club Alpha', 'dddddddd-0000-4000-8000-000000000001', (thu - 1)::text::timestamptz, '21:00', '/storage/flyers/t.jpg', 'active'),
    ('eeeeeeee-0000-4000-8000-000000000108', 'Thu Night', 'Club Alpha', 'dddddddd-0000-4000-8000-000000000001', (thu)::text::timestamptz, '21:00', '/storage/flyers/th.jpg', 'active'),
    ('eeeeeeee-0000-4000-8000-000000000102', 'Fri Night', 'Club Alpha', 'dddddddd-0000-4000-8000-000000000001', (thu + 1)::text::timestamptz, '21:00', '/storage/flyers/f1.jpg', 'active'),
    ('eeeeeeee-0000-4000-8000-000000000103', 'Sat Late', 'Hall Beta', 'dddddddd-0000-4000-8000-000000000002', (thu + 2)::text::timestamptz, '23:00', '/storage/flyers/s1.jpg', 'active'),
    ('eeeeeeee-0000-4000-8000-000000000104', 'Sat Early', 'Hall Beta', 'dddddddd-0000-4000-8000-000000000002', (thu + 2)::text::timestamptz, '19:00', '/storage/flyers/s2.jpg', 'active'),
    ('eeeeeeee-0000-4000-8000-000000000105', 'Sun Day', 'Club Alpha', 'dddddddd-0000-4000-8000-000000000001', (thu + 3)::text::timestamptz, null, '/storage/flyers/u1.jpg', 'active'),
    ('eeeeeeee-0000-4000-8000-000000000106', 'Mon After', 'Club Alpha', 'dddddddd-0000-4000-8000-000000000001', (thu + 4)::text::timestamptz, null, '/storage/flyers/m1.jpg', 'active'),
    ('eeeeeeee-0000-4000-8000-000000000107', 'Sat Cancelled', 'Club Alpha', 'dddddddd-0000-4000-8000-000000000001', (thu + 2)::text::timestamptz, null, '/storage/flyers/x1.jpg', 'cancelled'),
    -- week after: a Thursday event at 21:00, used for the "before / after events start" catch-up
    ('eeeeeeee-0000-4000-8000-000000000201', 'Next Thu', 'Club Alpha', 'dddddddd-0000-4000-8000-000000000001', (thu + 7)::text::timestamptz, '21:00', '/storage/flyers/n1.jpg', 'active'),
    -- two weeks after: Thursday event at 21:00, no earlier tick, so a 21:00 Thursday tick must skip
    ('eeeeeeee-0000-4000-8000-000000000301', 'Later Thu', 'Club Alpha', 'dddddddd-0000-4000-8000-000000000001', (thu + 14)::text::timestamptz, '21:00', '/storage/flyers/l1.jpg', 'active'),
    -- three weeks after: Thursday event with no start time — catch-up is allowed all day Thursday
    ('eeeeeeee-0000-4000-8000-000000000401', 'Open Thu', 'Club Alpha', 'dddddddd-0000-4000-8000-000000000001', (thu + 21)::text::timestamptz, null, '/storage/flyers/o1.jpg', 'active');
  perform pg_temp.as_user('service_role');
  r := public.social_roundup_ensure((tue::text || ' 08:59 America/Detroit')::timestamptz);
  assert r->>'roundup' = 'skipped', 'before 9 AM Tuesday: ' || r;
  r := public.social_roundup_ensure(((tue - 1)::text || ' 12:00 America/Detroit')::timestamptz);
  assert r->>'roundup' = 'skipped', 'Monday skipped';
  r := public.social_roundup_ensure(((tue + 3)::text || ' 12:00 America/Detroit')::timestamptz);
  assert r->>'roundup' = 'skipped', 'Friday skipped';
  r := public.social_roundup_ensure((tue::text || ' 09:00 America/Detroit')::timestamptz);
  assert r->>'roundup' = 'created' and (r->>'weekend_start')::date = thu and (r->>'weekend_end')::date = thu + 3, 'created at 9 AM: ' || r;
  sid := (r->>'id')::uuid; insert into ids values ('roundup', sid);
  assert (select name from public.social_sets where id = sid)
       = 'This weekend, ' || trim(to_char(thu, 'Mon')) || ' ' || extract(day from thu)::int, 'name uses the Thursday';
  assert (select string_agg(e.title, ',' order by i.sort_order) from public.social_set_items i join public.events e on e.id = i.event_id where i.set_id = sid)
       = 'Thu Night,Fri Night,Sat Early,Sat Late,Sun Day', 'Thu..Sun only, by day then time, cancelled and Wed/Mon out';
  r := public.social_roundup_ensure(((tue + 1)::text || ' 10:00 America/Detroit')::timestamptz);
  assert r->>'roundup' = 'exists' and (r->>'id')::uuid = sid, 'once per weekend (Wednesday catch-up sees it)';
  r := public.social_roundup_ensure(((tue + 2)::text || ' 08:00 America/Detroit')::timestamptz);
  assert r->>'roundup' = 'exists', 'Thursday morning before events start still sees it';
  assert (select count(*) from public.notifications where kind = 'social_roundup' and user_id = '00000000-0000-4000-a000-000000000013') = 1, 'admin told once';
  -- the week after: Thursday 20:59 (before the 21:00 event) builds it if Tuesday was missed
  r := public.social_roundup_ensure(((thu + 7)::text || ' 20:59 America/Detroit')::timestamptz);
  assert r->>'roundup' = 'created' and (r->>'weekend_start')::date = thu + 7, 'missed Tuesday caught up Thursday before events start: ' || r;
  -- two weeks after: Thursday 21:00 is at/after the event start — do not build, and Friday cannot catch up
  r := public.social_roundup_ensure(((thu + 14)::text || ' 21:00 America/Detroit')::timestamptz);
  assert r->>'roundup' = 'skipped', 'Thursday at event start is too late: ' || r;
  r := public.social_roundup_ensure(((thu + 15)::text || ' 10:00 America/Detroit')::timestamptz);
  assert r->>'roundup' = 'skipped', 'do not build after Thursday';
  assert not exists (select 1 from public.social_sets where kind = 'roundup' and weekend_start = thu + 14), 'no late roundup row';
  -- three weeks after: no start time, so all day Thursday is allowed
  r := public.social_roundup_ensure(((thu + 21)::text || ' 23:00 America/Detroit')::timestamptz);
  assert r->>'roundup' = 'created' and (r->>'weekend_start')::date = thu + 21, 'no start time: catch-up all day Thursday: ' || r;
  assert pg_temp.errs(format($q$select public.social_post_begin('%s', array['instagram'])$q$, sid)) ~ '^not_ready', 'unapproved roundup cannot post';
end $$;
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000013'); set local role authenticated;
do $$ declare sid uuid := (select v from ids where k = 'roundup'); r jsonb; begin
  r := public.social_roundup_get();
  assert r is not null and (r->>'kind') = 'roundup' and (r->>'item_count')::int >= 1, 'roundup_get returns the nearest roundup';
  assert (r->>'weekend_end')::date = (r->>'weekend_start')::date + 3, 'weekend_end is Sunday (start + 3): ' || r;
  assert pg_temp.errs(format($q$select public.social_schedule('%s', array['instagram'], now() + interval '1 day')$q$, sid)) ~ '^not_ready', 'schedule needs approval';
  assert pg_temp.errs(format($q$select public.social_roundup_approve('%s', array['instagram'], 'yesterday-ish')$q$, sid)) ~ '^validation', 'bad when';
  assert coalesce(pg_temp.errs(format($q$select public.social_roundup_approve('%s', array['instagram'], 'now')$q$, (select v from ids where k = 'solo'))), 'null') ~ '^not_approvable', 'manual set not approvable: ' || coalesce(pg_temp.errs(format($q$select public.social_roundup_approve('%s', array['instagram'], 'now')$q$, (select v from ids where k = 'solo'))), 'null');
  r := public.social_roundup_approve(sid, array['instagram'], 'now');
  assert r->'set'->>'status' = 'scheduled' and r->'set'->>'approved_at' is not null and r->'posts'->0->>'kind' = 'carousel', 'approved now: ' || r;
  assert pg_temp.errs(format($q$select public.social_roundup_approve('%s', array['instagram'], 'now')$q$, sid)) ~ '^not_approvable', 'approve once';
end $$;
reset role;
select pg_temp.as_user('service_role'); set local role service_role;
do $$ declare sid uuid := (select v from ids where k = 'roundup'); r jsonb; begin
  r := public.social_post_begin(sid);
  assert jsonb_array_length(r->'posts') = 1 and r->'posts'->0->>'status' = 'posting', 'post-now claims the approved row: ' || r;
  assert r->'posts'->0->>'idempotency_key' !~ ':now$', 'claimed the scheduled row, did not add a :now row';
  assert jsonb_array_length(public.social_posts_claim_due(5)) = 0, 'tick cannot also take it';
end $$;
reset role;

-- ── H: cancel ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000013'); set local role authenticated;
do $$ declare r jsonb; sid uuid; begin
  r := public.social_create_set('Cancel me', array['eeeeeeee-0000-4000-8000-000000000002']::uuid[]);
  sid := (r->>'id')::uuid;
  perform public.social_schedule(sid, array['facebook'], now() + interval '3 days');
  r := public.social_cancel_schedule(sid);
  assert r->>'status' = 'cancelled' and (r->>'cancelled_posts')::int = 1, 'cancelled';
  assert pg_temp.errs(format($q$select public.social_cancel_schedule('%s')$q$, sid)) ~ '^conflict: nothing is scheduled', 'cancel twice';
  r := public.social_schedule(sid, array['facebook'], now() + interval '4 days');
  assert r->'set'->>'status' = 'scheduled', 'can schedule again after cancelling';
  r := public.social_post_status(sid);
  assert r->>'set_status' = 'scheduled' and jsonb_array_length(r->'posts') = 2, 'status lists cancelled + scheduled rows';
end $$;
reset role;

select 'ADMIN SOCIAL POSTING PASSED (' || (select count(*) from public.social_posts) || ' post rows)';
rollback;
