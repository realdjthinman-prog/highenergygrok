-- Content flags (run by run_content_flags.sh on the live-like schema). Synthetic data only.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values
  ('00000000-0000-4000-c000-000000000001', 'promoter@example.test'),
  ('00000000-0000-4000-c000-000000000002', 'venue@example.test'),
  ('00000000-0000-4000-c000-000000000003', 'admin@example.test'),
  ('00000000-0000-4000-c000-000000000011', 'r1@example.test'),
  ('00000000-0000-4000-c000-000000000012', 'r2@example.test'),
  ('00000000-0000-4000-c000-000000000013', 'r3@example.test');
insert into public.app_admins (user_id) values ('00000000-0000-4000-c000-000000000003');
insert into public.user_roles (user_id, role) values ('00000000-0000-4000-c000-000000000001', 'promoter'), ('00000000-0000-4000-c000-000000000002', 'venue');

create or replace function pg_temp.as_user(r text, sub text default null) returns void language plpgsql as $f$
begin perform set_config('request.jwt.claims', case when r is null then '' else json_build_object('role', r, 'sub', sub)::text end, true); end $f$;
create or replace function pg_temp.err(sql text) returns text language plpgsql as $f$
declare st text; dt text; msg text;
begin execute sql; return null;
exception when others then get stacked diagnostics st = returned_sqlstate, dt = pg_exception_detail, msg = message_text;
  return st || ':' || coalesce(nullif(dt, ''), msg); end $f$;
grant execute on function pg_temp.err(text) to anon, authenticated, service_role;
create temp table ids (k text primary key, v uuid); grant all on ids to anon, authenticated, service_role;
-- a flyer submit with a distinct title / venue / date per call (no dedup between them)
create or replace function pg_temp.ev(t text, d int, rid uuid default null) returns jsonb language sql as $f$
  select jsonb_build_object('title', t, 'event_date', (date '2027-02-01' + d)::text, 'venue', 'Club ' || t,
    'flyer_url', 'https://abc.supabase.co/storage/v1/object/public/flyers/u/x/' || md5(t) || '.jpg')
    || case when rid is null then '{}'::jsonb else jsonb_build_object('moderation_read_id', rid) end
$f$;
grant execute on function pg_temp.ev(text, int, uuid) to authenticated, service_role;
create or replace function pg_temp.mod(lvl text, cat text default 'nudity_sexual') returns jsonb language sql as $f$
  select jsonb_build_object('level', lvl, 'flagged', case when lvl = 'none' then '[]'::jsonb
    else jsonb_build_array(jsonb_build_object('category', cat, 'severity', lvl, 'reason', 'test ' || lvl)) end)
$f$;
grant execute on function pg_temp.mod(text, text) to service_role;

-- ── A. rules agreement, plain publish ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000001'); set local role authenticated;
do $$
declare r jsonb;
begin
  assert pg_temp.err($q$select public.submit_flyer(pg_temp.ev('No Rules', 1))$q$) = '42501:rules_not_accepted', 'rules must be accepted first';
  r := public.my_content_standing();
  assert r->>'rules_accepted_at' is null and (r->>'strikes')::int = 0 and not (r->>'suspended')::boolean, 'fresh standing: ' || r;
  r := public.accept_content_rules();
  assert r->>'rules_accepted_at' is not null, 'accepted: ' || r;
  r := public.submit_flyer(pg_temp.ev('Clean Night', 2));
  assert r->>'action' = 'created' and r->'review' is null, 'no read -> published normally: ' || r;
  assert not (select is_hidden from public.events where id = (r->>'event_id')::uuid), 'visible';
  assert pg_temp.err('select count(*) from public.content_flags') like '42501:%', 'clients cannot read content_flags';
  assert pg_temp.err('select count(*) from he_private.flyer_reads') like '42501:%', 'clients cannot read flyer_reads';
  assert pg_temp.err($q$select public.he_record_flyer_read(auth.uid(), '{"level":"none"}')$q$) like '42501:%', 'clients cannot record a read';
  assert pg_temp.err($q$insert into public.user_content_standing (user_id) values (auth.uid())$q$) like '42501:%', 'no client writes to standing';
  assert (select count(*) from public.user_content_standing) = 1, 'own standing row only';
end $$;
reset role;

-- ── B. low read -> published hidden for review ──
select pg_temp.as_user('service_role'); set local role service_role;
insert into ids select 'low', (public.he_record_flyer_read('00000000-0000-4000-c000-000000000001', pg_temp.mod('low', 'drugs_weapons_promo'))->>'read_id')::uuid;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000001'); set local role authenticated;
do $$
declare r jsonb; e uuid;
begin
  r := public.submit_flyer(pg_temp.ev('Borderline Night', 3, (select v from ids where k = 'low')));
  assert r->>'action' = 'created' and (r->>'review')::boolean, 'low -> review: ' || r;
  e := (r->>'event_id')::uuid; insert into ids values ('low_ev', e);
  assert (select is_hidden and hidden_reason = 'Under review: content check' from public.events where id = e), 'hidden for review';
  assert (public.my_content_standing()->>'under_review')::int = 1, 'standing counts the event under review';
  assert (public.my_content_standing()->>'strikes')::int = 0, 'low is not a strike';
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.content_flags where source = 'ai' and severity = 'low' and event_id = (select v from ids where k = 'low_ev')
          and flyer_url like 'https://%' and categories->0->>'category' = 'drugs_weapons_promo') = 1, 'low flag row with the event and flyer';
  assert (select event_id from he_private.flyer_reads where id = (select v from ids where k = 'low')) = (select v from ids where k = 'low_ev'), 'read linked to the event';
end $$;

-- ── C. high read -> strike now, publish refused (with and without the read id) ──
select pg_temp.as_user('service_role'); set local role service_role;
do $$
declare r jsonb;
begin
  r := public.he_record_flyer_read('00000000-0000-4000-c000-000000000001', pg_temp.mod('high'), 4, 'video');
  assert r->>'level' = 'high' and r->>'flag_id' is not null and (r->>'strikes')::int = 1 and not (r->>'suspended')::boolean, 'high read: ' || r;
  insert into ids values ('high', (r->>'read_id')::uuid);
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000001'); set local role authenticated;
do $$ begin
  assert pg_temp.err(format($q$select public.submit_flyer(pg_temp.ev('Bad Night', 4, %L))$q$, (select v from ids where k = 'high'))) = '42501:content_blocked', 'high read refused';
  assert pg_temp.err($q$select public.submit_flyer(pg_temp.ev('Bad Night', 4))$q$) = '42501:content_blocked', 'no read id: latest read (high) refuses';
  assert (public.my_content_standing()->>'strikes')::int = 1, 'refusals do not add strikes';
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.content_flags where source = 'ai' and severity = 'high' and event_id is null and flyer_url is null) = 1, 'refused upload: flag without event or image';
  assert (select count(*) from public.notifications where user_id = '00000000-0000-4000-c000-000000000001' and kind = 'content_blocked') = 1, 'user told';
end $$;

-- ── D. a later clean read publishes; another user's read id is ignored ──
select pg_temp.as_user('service_role'); set local role service_role;
insert into ids select 'clean', (public.he_record_flyer_read('00000000-0000-4000-c000-000000000001', pg_temp.mod('none'))->>'read_id')::uuid;
insert into ids select 'v_low', (public.he_record_flyer_read('00000000-0000-4000-c000-000000000002', pg_temp.mod('low'))->>'read_id')::uuid;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000001'); set local role authenticated;
do $$
declare r jsonb;
begin
  r := public.submit_flyer(pg_temp.ev('Fixed Night', 5, (select v from ids where k = 'clean')));
  assert r->>'action' = 'created' and r->'review' is null, 'clean read publishes: ' || r;
  r := public.submit_flyer(pg_temp.ev('Borrowed Read', 6, (select v from ids where k = 'v_low')));
  assert r->>'action' = 'created' and r->'review' is null, 'someone else''s read is ignored (own latest = clean): ' || r;
  assert (select primary_extracted is null or not (primary_extracted ? 'moderation_read_id') from public.events where id = (r->>'event_id')::uuid), 'read id not stored';
end $$;
reset role;

-- ── E. 3 strikes -> suspended; restore ──
select pg_temp.as_user('service_role'); set local role service_role;
do $$
declare r jsonb;
begin
  perform public.he_record_flyer_read('00000000-0000-4000-c000-000000000001', pg_temp.mod('high', 'hate_symbols'));
  r := public.he_record_flyer_read('00000000-0000-4000-c000-000000000001', pg_temp.mod('high', 'violence_gore'));
  assert (r->>'strikes')::int = 3 and (r->>'suspended')::boolean, '3 strikes suspend: ' || r;
  insert into ids values ('clean2', (public.he_record_flyer_read('00000000-0000-4000-c000-000000000001', pg_temp.mod('none'))->>'read_id')::uuid);
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000001'); set local role authenticated;
do $$ begin
  assert not public.he_can_create(), 'suspended: cannot create';
  assert not public.he_may_analyse(null), 'suspended: no flyer reads';
  assert pg_temp.err(format($q$select public.submit_flyer(pg_temp.ev('Late Night', 7, %L))$q$, (select v from ids where k = 'clean2'))) = '42501:posting_suspended', 'suspended: submit refused';
  assert (public.my_content_standing()->>'suspended')::boolean and public.my_content_standing()->>'suspended_reason' = '3 content strikes', 'told why';
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.notifications where user_id = '00000000-0000-4000-c000-000000000001' and kind = 'posting_suspended') = 1, 'suspension notice once';
end $$;
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000002'); set local role authenticated;
do $$ begin
  assert pg_temp.err($q$select public.admin_set_posting('00000000-0000-4000-c000-000000000001', false)$q$) like '42501:%', 'non-admin cannot restore';
  assert pg_temp.err($q$select * from public.admin_list_flags()$q$) like '42501:%', 'non-admin cannot list flags';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000003'); set local role authenticated;
do $$
declare r jsonb;
begin
  r := public.admin_set_posting('00000000-0000-4000-c000-000000000001', false, 'second chance');
  assert not (r->>'suspended')::boolean and (r->>'strikes')::int = 0 and (r->>'changed')::boolean, 'restored, strikes reset: ' || r;
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000001'); set local role authenticated;
do $$ begin
  assert public.he_can_create(), 'restored: can create';
  assert (public.submit_flyer(pg_temp.ev('Back Night', 8, (select v from ids where k = 'clean2'))))->>'action' = 'created', 'restored: posts again';
end $$;
reset role;

-- ── F. reports: one per user, 3 distinct -> hidden; own event refused ──
-- (the venue's latest read is the low one from D: read a clean flyer first)
select pg_temp.as_user('service_role'); set local role service_role;
select public.he_record_flyer_read('00000000-0000-4000-c000-000000000002', pg_temp.mod('none')) is not null;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000002'); set local role authenticated;
do $$
declare r jsonb;
begin
  perform public.accept_content_rules();
  r := public.submit_flyer(pg_temp.ev('Venue Night', 9));
  insert into ids values ('rep_ev', (r->>'event_id')::uuid);
  assert pg_temp.err(format('select public.report_event(%L)', (r->>'event_id'))) = '22023:own_event', 'cannot report own event';
end $$;
reset role;
do $$
declare e uuid := (select v from ids where k = 'rep_ev'); r jsonb; u text;
begin
  foreach u in array array['00000000-0000-4000-c000-000000000011', '00000000-0000-4000-c000-000000000012'] loop
    perform pg_temp.as_user('authenticated', u); set local role authenticated;
    r := public.report_event(e, 'spam');
    assert (r->>'reported')::boolean and not (r->>'already')::boolean and not (r->>'hidden')::boolean, 'report: ' || r;
    reset role;
  end loop;
  perform pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000011'); set local role authenticated;
  r := public.report_event(e, 'nudity');
  assert (r->>'already')::boolean and not (r->>'hidden')::boolean, 'second report by the same user does not count: ' || r;
  assert pg_temp.err(format('select public.report_event(%L, %L)', e, 'whatever')) = '22023:bad_reason', 'unknown reason refused';
  reset role;
  assert not (select is_hidden from public.events where id = e), '2 reports: still visible';
  perform pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000013'); set local role authenticated;
  r := public.report_event(e, null);
  assert (r->>'hidden')::boolean, '3rd distinct report hides: ' || r;
  reset role;
  assert (select is_hidden and hidden_reason = 'Under review: reported' from public.events where id = e), 'hidden for review';
  assert (select count(*) from public.notifications where user_id = '00000000-0000-4000-c000-000000000002' and kind = 'event_under_review') = 1, 'owner told';
end $$;
select pg_temp.as_user('anon'); set local role anon;
do $$ begin
  assert not has_function_privilege('anon', 'public.report_event(uuid,text)', 'execute'), 'anon cannot report';
end $$;
reset role;

-- ── G. admin: list, approve, remove (no owner restore), warn ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000003'); set local role authenticated;
do $$
declare r jsonb; n int; fid uuid; e uuid := (select v from ids where k = 'rep_ev'); le uuid := (select v from ids where k = 'low_ev');
begin
  select count(*) into n from public.admin_list_flags('open');
  assert n = 7, 'open flags: 1 low ai + 3 high ai + 3 reports, got ' || n;
  assert (select severity from public.admin_list_flags('open') limit 1) = 'high', 'high first';
  assert (select reports from public.admin_list_flags('open') f where f.event_id = e limit 1) = 3, 'report count per event';
  assert (select user_email from public.admin_list_flags('open') f where f.event_id = le) = 'promoter@example.test', 'uploader shown';
  assert pg_temp.err($q$select * from public.admin_list_flags('nope')$q$) = '22023:bad_status', 'bad status';
  -- approve one report: the event comes back and every open report on it closes
  select f.id into fid from public.admin_list_flags('open') f where f.event_id = e limit 1;
  r := public.admin_review_flag(fid, 'approve', 'fine');
  assert not (select is_hidden from public.events where id = e), 'approved: visible again';
  assert (select count(*) from public.admin_list_flags('approved') f where f.event_id = e) = 3, 'all 3 reports approved';
  -- remove the low event: removed and an owner restore keeps it hidden
  select f.id into fid from public.admin_list_flags('open') f where f.event_id = le;
  r := public.admin_review_flag(fid, 'remove', null);
  assert (select removed_at is not null and hidden_before_removed and hidden_reason = 'Removed: content rules' from public.events where id = le), 'removed';
  -- warn: an admin strike for the uploader of a high flag
  select f.id into fid from public.admin_list_flags('open') f where f.severity = 'high' limit 1;
  r := public.admin_review_flag(fid, 'warn', 'last warning');
  assert (r->>'strikes')::int = 1, 'warning is a strike after the reset: ' || r;
  assert pg_temp.err(format($q$select public.admin_review_flag(%L, 'explode')$q$, fid)) = '22023:bad_action', 'bad action';
  -- approve a (false positive) high flag: no longer a strike
  select f.id into fid from public.admin_list_flags('open') f where f.severity = 'high' limit 1;
  r := public.admin_review_flag(fid, 'approve', null);
  assert (select count(*) from public.admin_list_flags('warned')) = 2, 'warned list: the flag + the admin strike';
  -- suspend by hand
  r := public.admin_set_posting('00000000-0000-4000-c000-000000000002', true, 'spam flyers');
  assert (r->>'suspended')::boolean, 'manual suspend';
  r := public.admin_set_posting('00000000-0000-4000-c000-000000000002', false);
  assert not (r->>'suspended')::boolean, 'manual restore';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000001'); set local role authenticated;
do $$
declare le uuid := (select v from ids where k = 'low_ev');
begin
  perform public.restore_event(le);
  assert (select removed_at is null and is_hidden from public.events where id = le), 'owner restore leaves a content removal hidden';
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.notifications where user_id = '00000000-0000-4000-c000-000000000001' and kind = 'content_warning') = 1, 'warning notice';
  assert (select count(*) from public.notifications where user_id = '00000000-0000-4000-c000-000000000001' and kind = 'event_removed') = 1, 'removal notice';
  assert (select count(*) from public.admin_audit_log where action like 'flag_%') = 4, 'audited';
end $$;

-- ── G2. owner re-read of a published flyer: one low review flag, no strike ──
select pg_temp.as_user('service_role'); set local role service_role;
do $$
declare r jsonb; e uuid := (select v from ids where k = 'rep_ev');
begin
  r := public.he_record_flyer_read('00000000-0000-4000-c000-000000000002', pg_temp.mod('high'), 1, 'image', e);
  assert r->>'flag_id' is not null and (r->>'strikes')::int = 0, 're-read: flag, no strike: ' || r;
  r := public.he_record_flyer_read('00000000-0000-4000-c000-000000000002', pg_temp.mod('high'), 1, 'image', e);
  assert r->>'flag_id' is null, 'only one open flag per event from re-reads';
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.content_flags where source = 'ai' and event_id = (select v from ids where k = 'rep_ev') and severity = 'low' and flyer_url is not null) = 1, 're-read flag row';
  assert not (select is_hidden from public.events where id = (select v from ids where k = 'rep_ev')), 're-read hides nothing';
end $$;

-- ── H. admins: never flagged or blocked ──
select pg_temp.as_user('service_role'); set local role service_role;
insert into ids select 'adm_high', (public.he_record_flyer_read('00000000-0000-4000-c000-000000000003', pg_temp.mod('high'))->>'read_id')::uuid;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000003'); set local role authenticated;
do $$ begin
  assert (public.submit_flyer(pg_temp.ev('Admin Night', 10, (select v from ids where k = 'adm_high'))))->>'action' = 'created', 'admin not blocked';
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.content_flags where user_id = '00000000-0000-4000-c000-000000000003') = 0, 'no flag for admins';
end $$;

select 'CONTENT FLAGS PASSED' as result;
rollback;
