-- Calls every function the db-hardening migration touches (and the 9 public RPCs' pure helpers) with sample arguments and records a
-- fingerprint of the result (or the error state) in temp table hh_snap under the tag given by :'tag'. Run before and after the migration; the
-- two must match. Skips functions that do not exist in this database. Volatile functions record only ok / the error state.
-- psql -v tag=before -f db_hardening_snapshot.sql   (results land in hh_test.snap; scratch databases only)
select set_config('hh.tag', :'tag', false) \gset
create schema if not exists hh_test;
create table if not exists hh_test.snap (tag text, sig text, round int, res text, primary key (tag, sig, round));
create or replace function pg_temp.hh_sample(t oid, i int, pos int) returns text language plpgsql as $f$
declare tn text := format_type(t, null); txts text[] := array[
  'The Block Party @ Dave''s Bar & Grill - Fri 9pm to 2am', '123 N. Main St., Suite 4, Detroit, MI 48201 (corner of 5th)', 'DJ Thin Man ft. MC Flow w/ Special Guests LIVE',
  '', 'Weekly Friday Night Social 7:30 PM', '@some_handle_99', 'Dr. Jane Q. Public, Jr.', 'Michigan', '9:30pm', 'st 12', 'https://highenergy.app/storage/flyers/img_2838.jpeg?x=1'];
begin
  return case
    when tn = 'text' then quote_literal(txts[1 + (i * 3 + pos) % array_length(txts, 1)])
    when tn = 'jsonb' then quote_literal((array['{"title":"Party","start_time":"9pm","venue":"V","name":"A","city":"Detroit"}', '{}', '{"a":[1,2],"title":""}'])[1 + (i + pos) % 3]) || '::jsonb'
    when tn = 'date' then format('%L::date', date '2026-12-10' + i * 7 + pos)
    when tn = 'real' then format('%s::real', round((0.15 * i + 0.1 * pos)::numeric, 2))
    when tn = 'double precision' then format('%s::double precision', 42.3 + i + pos)
    when tn = 'boolean' then (case when (i + pos) % 2 = 0 then 'true' else 'false' end)
    when tn = 'text[]' then 'array[''Promoter A'', ''promoter a'', ''DJ B'', '''']::text[]'
    when tn = 'date[]' then 'array[''2026-10-02'', ''2026-10-09'', ''2026-10-16'', ''2026-10-23'']::date[]'
    when tn = 'timestamp with time zone' then format('%L::timestamptz', timestamptz '2026-12-10 21:00-05' + i * interval '1 day')
    when tn = 'integer' then (i + pos)::text
    else 'null' end;
end $f$;
do $$
declare r record; args text; q text; v text; rnd int;
begin
  for r in
    select p.oid, p.oid::regprocedure::text sig, p.provolatile, p.proargtypes, p.prorettype
      from unnest(array[
      'public.events_default_main_page_status()',
      'public.haversine_m(double precision,double precision,double precision,double precision)',
      'public.he_daily_event_cap()',
      'public.he_new_account_pending_limit()',
      'public.he_parse_time(text)',
      'he_private.alert_is_placeholder(text)',
      'he_private.he_event_guard(jsonb)',
      'he_private.he_time_real(jsonb)',
      'he_private.he_title_junk(text)',
      'he_private.he_val_empty(jsonb)',
      'public.he_series_band(real,real,real,real,real,real,boolean,boolean)',
      'public.he_series_cadence(date,date[])',
      'public.he_series_compact(text)',
      'public.he_series_day(timestamp with time zone)',
      'public.he_series_fits(date,date,text)',
      'public.he_series_infer(date[])',
      'public.he_series_is_admin()',
      'public.he_series_is_junk_title(text)',
      'public.he_series_names(text[])',
      'public.he_series_norm_title(text)',
      'public.he_series_score(real,real,real,real,real)',
      'public.he_series_stamp_source()',
      'public.he_series_strict_eq(text,text)',
      'public.he_series_strict_title(text)',
      'public.he_series_time(text)',
      'public.he_series_title_sim(text,text)',
      'public.he_series_venue_key(text)',
      'public.he_trust_role_holders()',
      'legacy.event_venue_text(text,text,text)',
      'legacy.flyer_url_flags(text)',
      'legacy.incremental_plan()',
      'legacy.list_for_column(text,text[],boolean)',
      'legacy.normalize_flyer_url(text)',
      'legacy.parse_time(text)',
      'legacy.pick(jsonb,text[])',
      'legacy.plan_event_adoptions()',
      'legacy.role_from_text(text)',
      'legacy.split_names(text)',
      'legacy.state_abbr(text)',
      'legacy.to_float(text)',
      'legacy.to_int(text)',
      'legacy.to_ts(text)',
      'legacy.try_jsonb(text)',
      'legacy.unique_event_slug(text,text)',
      'public.norm_text(text)',
      'public.normalize_address(text)',
      'public.normalize_handle(text)',
      'public.normalize_name(text)',
      'public.normalize_person_name(text)',
      'public.parse_address(text)',
      'public.person_type_from_flyer(text,text)',
      'public.role_compatible(text[],text)',
      'public.street_base(text)',
      'public.tg_people_normalize()',
      'public.tg_venues_normalize()'
      ]) as l(s) join pg_proc p on p.oid = to_regprocedure(l.s)
     where p.prorettype <> 'trigger'::regtype
  loop
    for rnd in 1..(case when r.proargtypes::text = '' then 1 else 4 end) loop
      select coalesce(string_agg(pg_temp.hh_sample(t, rnd, ord::int), ', ' order by ord), '') into args
        from unnest(string_to_array(r.proargtypes::text, ' ')::oid[]) with ordinality as u(t, ord);
      q := format('select md5(coalesce(string_agg(t::text, ''|'' order by t::text), '''')) from %s(%s) t', split_part(r.sig, '(', 1), args);
      begin
        execute q into v;
        if r.provolatile = 'v' then v := 'ok'; end if;
      exception when others then v := 'ERR:' || sqlstate;
      end;
      insert into hh_test.snap values (current_setting('hh.tag'), r.sig, rnd, v) on conflict do nothing;
    end loop;
  end loop;
end $$;
select :'tag' as tag, count(distinct sig) as functions, count(*) filter (where res like 'ERR:%') as errors from hh_test.snap where tag = :'tag';
