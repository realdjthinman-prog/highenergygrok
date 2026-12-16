-- Door links (deploy/door-links/door_links.sql) on a THROWAWAY database with the ticketing engine. Synthetic data only.
-- Run by run_door_links.sh after run_ticketing_engine.sh has built the engine.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.fails(sql text, pat text) returns boolean language plpgsql as $f$
begin execute sql; return false; exception when others then return sqlerrm ~* pat; end $f$;
create or replace function pg_temp.h(t text) returns text language sql as $f$ select encode(sha256(convert_to(t, 'utf8')), 'hex') $f$;
create temp table v (k text primary key, j jsonb);
create or replace function pg_temp.put(k text, j jsonb) returns jsonb language sql as $f$ insert into v values (k, j) on conflict (k) do update set j = excluded.j returning j $f$;
create or replace function pg_temp.get(k text) returns jsonb language sql as $f$ select j from v where v.k = get.k $f$;

insert into public.events (id, title, event_date, venue, status, rsvp_enabled, rsvp_capacity, sell_tickets, reserve_pay_later, ticket_pricing_tiers) values
  ('d1111111-1111-4111-8111-111111111111', 'Door Night', (current_date + 1)::timestamptz, 'Club Door', 'active', true, 50, true, true,
   '[{"id":"ga","name":"GA","price":20},{"id":"list","name":"Guest list","price":0}]'::jsonb),
  ('d2222222-2222-4222-8222-222222222222', 'Other Night', (current_date + 2)::timestamptz, 'Club Door', 'active', true, 50, true, true, '[{"id":"ga","name":"GA","price":20}]'::jsonb),
  ('d3333333-3333-4333-8333-333333333333', 'Last Week', (current_date - 7)::timestamptz, 'Club Door', 'active', true, 50, true, true, '[{"id":"ga","name":"GA","price":20}]'::jsonb);

do $$ begin
  perform pg_temp.put('ada', public.tkt_book('d1111111-1111-4111-8111-111111111111', '00000000-0000-4000-e000-000000000001', 'reserve', '[{"tier_id":"ga","qty":1}]', 'Ada Lovelace', 'ada@example.test', 'idem-door-0001'));
  perform pg_temp.put('bo', public.tkt_book('d1111111-1111-4111-8111-111111111111', '00000000-0000-4000-e000-000000000002', 'reserve', '[{"tier_id":"list","qty":1}]', 'Bo Diddley', 'bo@example.test', 'idem-door-0002'));
end $$;

-- 1. when phones stop working
do $$ declare e timestamptz; begin
  e := public.door_ctx_ends('event', 'd1111111-1111-4111-8111-111111111111');
  assert e = ((current_date + 2)::timestamp + interval '10 hours') at time zone 'America/Detroit', 'the morning after, 10:00 Detroit: ' || e;
  update public.events set ends_at = (current_date + 2)::timestamptz + interval '3 hours' where id = 'd2222222-2222-4222-8222-222222222222';
  assert public.door_ctx_ends('event', 'd2222222-2222-4222-8222-222222222222') = (current_date + 2)::timestamptz + interval '9 hours', 'ends_at + 6 h';
  update public.events set end_date = current_date + 3, ends_at = null where id = 'd2222222-2222-4222-8222-222222222222';
  assert public.door_ctx_ends('event', 'd2222222-2222-4222-8222-222222222222') = ((current_date + 4)::timestamp + interval '10 hours') at time zone 'America/Detroit', 'multi-day: after the last night';
  assert public.door_ctx_ends('event', gen_random_uuid()) is null, 'no such event';
  assert pg_temp.fails($q$select public.door_link_open('event', 'd3333333-3333-4333-8333-333333333333', '00000000-0000-4000-e000-0000000000ad', 'tok_ended_aaaaaaaaaaaaaaaa')$q$, 'event_ended:'), 'past event: no link';
end $$;

-- 2. one open link per door
do $$ declare s jsonb; begin
  s := public.door_link_open('event', 'd1111111-1111-4111-8111-111111111111', '00000000-0000-4000-e000-0000000000ad', 'tok_door_aaaaaaaaaaaaaaaaaa');
  assert s->'link'->>'token' = 'tok_door_aaaaaaaaaaaaaaaaaa' and (s->'link'->>'allow_collect')::boolean = false, 'link made, payment off by default';
  s := public.door_link_open('event', 'd1111111-1111-4111-8111-111111111111', '00000000-0000-4000-e000-0000000000ad', 'tok_door_bbbbbbbbbbbbbbbbbb');
  assert s->'link'->>'token' = 'tok_door_aaaaaaaaaaaaaaaaaa', 'the same open link comes back';
  perform pg_temp.put('link', s->'link');
  assert public.door_link_public('tok_door_aaaaaaaaaaaaaaaaaa')->>'state' = 'open', 'public: open';
  assert public.door_link_public('tok_door_aaaaaaaaaaaaaaaaaa')->'ctx'->>'title' = 'Door Night', 'public: the event title';
  assert public.door_link_public('nope_nope_nope_nope_nope') is null, 'unknown token';
end $$;

-- 3. codes: 10 minutes, one phone, 5 wrong tries burn a code
do $$ declare l uuid := (pg_temp.get('link')->>'id')::uuid; r jsonb; i int; begin
  r := public.door_code_new(l, 'event', 'd1111111-1111-4111-8111-111111111111', pg_temp.h('tok_door_aaaaaaaaaaaaaaaaaa:111111'), 'j…@e…', 'Jo', '00000000-0000-4000-e000-0000000000ad');
  assert r->>'code_id' is not null and (r->>'expires_at')::timestamptz between now() + interval '9 minutes' and now() + interval '11 minutes', 'code made, 10 min';
  assert not (public.door_links_state('event', 'd1111111-1111-4111-8111-111111111111')::text ~ pg_temp.h('tok_door_aaaaaaaaaaaaaaaaaa:111111')), 'state never shows a code hash';
  for i in 1..5 loop
    r := public.door_redeem('tok_door_aaaaaaaaaaaaaaaaaa', pg_temp.h('tok_door_aaaaaaaaaaaaaaaaaa:000000'), pg_temp.h('sess-x' || i), 'iPhone');
    assert r->>'error' = 'bad_code', 'wrong code ' || i;
  end loop;
  assert (select burned_at is not null and attempts = 5 from public.door_codes where link_id = l order by created_at limit 1), 'five wrong tries burn the code';
  r := public.door_redeem('tok_door_aaaaaaaaaaaaaaaaaa', pg_temp.h('tok_door_aaaaaaaaaaaaaaaaaa:111111'), pg_temp.h('sess-1'), 'iPhone');
  assert r->>'error' = 'bad_code', 'a burned code no longer works';
  update public.door_links set fails = 0, fails_since = null where id = l;
  r := public.door_code_new(l, 'event', 'd1111111-1111-4111-8111-111111111111', pg_temp.h('tok_door_aaaaaaaaaaaaaaaaaa:222222'), 'j…@e…', 'Jo', '00000000-0000-4000-e000-0000000000ad');
  r := public.door_redeem('tok_door_aaaaaaaaaaaaaaaaaa', pg_temp.h('tok_door_aaaaaaaaaaaaaaaaaa:222222'), pg_temp.h('sess-jo'), 'iPhone · Safari');
  assert (r->>'ok')::boolean and r->>'staff_name' = 'Jo' and (r->>'allow_collect')::boolean = false, 'redeemed: ' || r::text;
  assert (r->>'expires_at')::timestamptz = least(public.door_ctx_ends('event', 'd1111111-1111-4111-8111-111111111111'), now() + interval '48 hours'), 'session until 6 h after the event (cap 48 h)';
  perform pg_temp.put('jo', r);
  assert public.door_redeem('tok_door_aaaaaaaaaaaaaaaaaa', pg_temp.h('tok_door_aaaaaaaaaaaaaaaaaa:222222'), pg_temp.h('sess-jo2'), 'x')->>'error' = 'bad_code', 'one phone per code';
  assert pg_temp.fails($q$select public.door_redeem('tok_door_aaaaaaaaaaaaaaaaaa', 'x', 'not-a-hash', 'x')$q$, 'validation:'), 'session key must be a sha256';
  update public.door_codes set expires_at = now() - interval '1 second' where link_id = l and used_at is null;
end $$;

-- 4. the link lockout
do $$ declare l uuid := (pg_temp.get('link')->>'id')::uuid; r jsonb; i int; begin
  update public.door_links set fails = 0, fails_since = null where id = l;
  perform public.door_code_new(l, 'event', 'd1111111-1111-4111-8111-111111111111', pg_temp.h('tok_door_aaaaaaaaaaaaaaaaaa:333333'), 'k…@e…', null, '00000000-0000-4000-e000-0000000000ad');
  for i in 1..20 loop r := public.door_redeem('tok_door_aaaaaaaaaaaaaaaaaa', pg_temp.h('wrong' || i), pg_temp.h('sess-l' || i), 'x'); end loop;
  assert r->>'error' = 'locked' and r->>'locked_until' is not null, 'locked after 20: ' || r::text;
  assert public.door_redeem('tok_door_aaaaaaaaaaaaaaaaaa', pg_temp.h('tok_door_aaaaaaaaaaaaaaaaaa:333333'), pg_temp.h('sess-k'), 'x')->>'error' = 'locked', 'the right code waits too';
  assert public.door_link_public('tok_door_aaaaaaaaaaaaaaaaaa')->>'state' = 'locked', 'public: locked';
  update public.door_links set locked_until = null, fails = 0, fails_since = null where id = l;
end $$;

-- 5. the session; the 10-codes-an-hour cap
do $$ declare s jsonb; l uuid := (pg_temp.get('link')->>'id')::uuid; i int; begin
  s := public.door_session_check(pg_temp.h('sess-jo'));
  assert s->>'ctx_id' = 'd1111111-1111-4111-8111-111111111111' and s->>'staff_name' = 'Jo', 'session good: ' || coalesce(s::text, 'null');
  assert public.door_session_check(pg_temp.h('nobody')) is null, 'unknown key';
  assert jsonb_array_length(public.door_links_state('event', 'd1111111-1111-4111-8111-111111111111')->'phones') = 1, 'one phone listed';
  assert not (public.door_links_state('event', 'd1111111-1111-4111-8111-111111111111')::text ~ pg_temp.h('sess-jo')), 'state never shows a session key';
  for i in 1..10 loop
    begin perform public.door_code_new(l, 'event', 'd1111111-1111-4111-8111-111111111111', pg_temp.h('cap' || i), 'c…@e…', null, '00000000-0000-4000-e000-0000000000ad');
    exception when others then assert sqlerrm ~ '^rate_limited:', sqlerrm; end;
  end loop;
  assert pg_temp.fails(format('select public.door_code_new(%L, ''event'', ''d1111111-1111-4111-8111-111111111111'', %L, ''x'', null, ''00000000-0000-4000-e000-0000000000ad'')', l, pg_temp.h('cap-over')), 'rate_limited:'), '10 codes an hour';
  assert pg_temp.fails(format('select public.door_code_new(%L, ''event'', ''d2222222-2222-4222-8222-222222222222'', %L, ''x'', null, ''00000000-0000-4000-e000-0000000000ad'')', l, pg_temp.h('x')), 'not_found:'), 'a link of another event';
end $$;

-- 6. staff guest list
do $$ declare g jsonb; begin
  g := public.tkt_guests_staff('event', 'd1111111-1111-4111-8111-111111111111', null, false);
  assert jsonb_array_length(g->'guests') = 2, 'two guests';
  assert g->'counts' = 'null'::jsonb and g->'by_tier' = '[]'::jsonb, 'no counts or totals';
  assert not (g::text ~* 'example\.test|Lovelace|Diddley|view_id|token|price_cents|paid_cents|discount_cents|"email"|"name"|party_size|pay_status|paid_via'), 'nothing private: ' || g::text;
  assert (select count(*) from jsonb_array_elements(g->'guests') x where x->>'holder_short' in ('Ada L.', 'Bo D.')) = 2, 'short names';
  assert not (g::text ~ 'owes_cents'), 'no amount owed when payment is off';
  g := public.tkt_guests_staff('event', 'd1111111-1111-4111-8111-111111111111', null, true);
  assert (select (x->>'owes_cents')::int from jsonb_array_elements(g->'guests') x where x->>'holder_short' = 'Ada L.') = 2000, 'owed amount when payment is on';
  assert jsonb_array_length(public.tkt_guests_staff('event', 'd1111111-1111-4111-8111-111111111111', 'ada', false)->'guests') = 1, 'name search';
  assert g->'event'->>'title' = 'Door Night' and g->'event' ? 'event_date', 'event head';
end $$;

-- 7. undo: own check-in, within 10 minutes; the activity log
do $$ declare me uuid := (pg_temp.get('jo')->>'session_id')::uuid; seat uuid; r jsonb; other uuid := '00000000-0000-4000-e000-0000000000ad'; act jsonb; begin
  select t.id into seat from public.ticket_seats t where t.holder_name = 'Bo Diddley' and t.event_id = 'd1111111-1111-4111-8111-111111111111';
  r := public.tkt_scan_apply(me, 'event', 'd1111111-1111-4111-8111-111111111111', seat, 'live', 5000);
  assert r->>'result' = 'admit', 'staff scan admits: ' || r::text;
  assert (select scanner_id from public.ticket_scans where id = (r->>'scan_id')::uuid) = me, 'the scan records the phone';
  assert public.door_can_undo(me, seat), 'own check-in: undo ok';
  assert not public.door_can_undo(other, seat), 'someone else''s check-in: no';
  update public.ticket_scans set at = at - interval '11 minutes', resolved_at = resolved_at - interval '11 minutes' where seat_id = seat;
  assert not public.door_can_undo(me, seat), 'older than 10 minutes: no';
  update public.ticket_scans set at = at + interval '11 minutes', resolved_at = resolved_at + interval '11 minutes' where seat_id = seat;
  perform public.tkt_undo(me, seat);
  assert not public.door_can_undo(me, seat), 'already undone: no';
  act := public.door_activity('event', 'd1111111-1111-4111-8111-111111111111');
  assert (select x->>'by' from jsonb_array_elements(act->'rows') x where x->>'result' = 'admit' limit 1) = 'Jo', 'activity: by Jo ' || act::text;
  assert (select x->>'guest' from jsonb_array_elements(act->'rows') x where x->>'result' = 'admit' limit 1) = 'Bo D.', 'activity: short name only';
  assert not (act::text ~* 'example\.test|Diddley'), 'activity: nothing private';
end $$;

-- 8. payment toggle, revoke one phone, link off, event ends
do $$ declare l uuid := (pg_temp.get('link')->>'id')::uuid; r jsonb; s2 jsonb; begin
  assert (public.door_link_set(l, 'event', 'd1111111-1111-4111-8111-111111111111', true)->'link'->>'allow_collect')::boolean, 'payment on';
  assert (public.door_session_check(pg_temp.h('sess-jo'))->>'allow_collect')::boolean, 'the phone sees it at once';
  update public.door_codes set created_at = created_at - interval '2 hours' where link_id = l;
  perform public.door_code_new(l, 'event', 'd1111111-1111-4111-8111-111111111111', pg_temp.h('tok_door_aaaaaaaaaaaaaaaaaa:444444'), 'm…@e…', 'Mo', '00000000-0000-4000-e000-0000000000ad');
  s2 := public.door_redeem('tok_door_aaaaaaaaaaaaaaaaaa', pg_temp.h('tok_door_aaaaaaaaaaaaaaaaaa:444444'), pg_temp.h('sess-mo'), 'Android');
  assert (s2->>'ok')::boolean, 'second phone';
  perform public.door_session_revoke((s2->>'session_id')::uuid, 'event', 'd1111111-1111-4111-8111-111111111111');
  assert public.door_session_check(pg_temp.h('sess-mo')) is null, 'removed phone is signed out';
  assert public.door_session_check(pg_temp.h('sess-jo')) is not null, 'the other phone stays';
  assert pg_temp.fails(format('select public.door_session_revoke(%L, ''event'', ''d2222222-2222-4222-8222-222222222222'')', (pg_temp.get('jo')->>'session_id')), 'not_found:'), 'only from its own event';
  perform public.door_session_end(pg_temp.h('sess-zz'));
  update public.events set event_date = (current_date - 3)::timestamptz where id = 'd1111111-1111-4111-8111-111111111111';
  assert public.door_session_check(pg_temp.h('sess-jo')) is null, 'event over: signed out';
  assert public.door_link_public('tok_door_aaaaaaaaaaaaaaaaaa')->>'state' = 'ended', 'public: ended';
  update public.events set event_date = (current_date + 1)::timestamptz where id = 'd1111111-1111-4111-8111-111111111111';
  assert public.door_session_check(pg_temp.h('sess-jo')) is not null, 'back on';
  perform public.door_code_new(l, 'event', 'd1111111-1111-4111-8111-111111111111', pg_temp.h('tok_door_aaaaaaaaaaaaaaaaaa:555555'), 'n…@e…', null, '00000000-0000-4000-e000-0000000000ad');
  r := public.door_link_revoke(l, 'event', 'd1111111-1111-4111-8111-111111111111');
  assert r->'link' = 'null'::jsonb and jsonb_array_length(r->'phones') = 0, 'link off: ' || r::text;
  assert public.door_session_check(pg_temp.h('sess-jo')) is null, 'every phone signed out';
  assert public.door_redeem('tok_door_aaaaaaaaaaaaaaaaaa', pg_temp.h('tok_door_aaaaaaaaaaaaaaaaaa:555555'), pg_temp.h('sess-n'), 'x')->>'error' = 'off', 'waiting codes die';
  assert public.door_link_public('tok_door_aaaaaaaaaaaaaaaaaa')->>'state' = 'off', 'public: off';
  r := public.door_link_open('event', 'd1111111-1111-4111-8111-111111111111', '00000000-0000-4000-e000-0000000000ad', 'tok_door_cccccccccccccccccc');
  assert r->'link'->>'token' = 'tok_door_cccccccccccccccccc', 'a fresh link after turning it off';
end $$;

-- 9. only the server
set role anon;
do $$ begin
  assert pg_temp.fails('select public.door_link_public(''tok_door_cccccccccccccccccc'')', 'permission denied'), 'anon: no function';
  assert pg_temp.fails('select count(*) from public.door_sessions', 'permission denied'), 'anon: no table';
end $$;
reset role;
set role authenticated;
do $$ begin
  assert pg_temp.fails('select public.door_session_check(''x'')', 'permission denied'), 'authenticated: no function';
  assert pg_temp.fails('select public.tkt_guests_staff(''event'', ''d1111111-1111-4111-8111-111111111111'')', 'permission denied'), 'authenticated: no staff list';
  assert pg_temp.fails('select count(*) from public.door_links', 'permission denied'), 'authenticated: no table';
end $$;
reset role;
rollback;   -- nothing is kept: the test can run again on the same database
select 'DOOR LINKS TEST OK';
