-- Read-only diagnostic. Writes nothing. One column (line), one result set; paste the lines to the bot.
-- Run AFTER 00_legacy_schema.sql + the staging parts. Shows:
--   * a one-line summary of the adoption plan
--   * every dump event that is NOT matched by an exact slug or exact title+date (will_insert / near-date / fuzzy), with the live candidate it would pair with
--   * for events that would still be inserted: the 2 best live candidates (title similarity, date difference in days)
--   * live events nobody pairs with
--   * slug matches whose title or date disagree (a possible cross-pairing)
-- Format: 'legacy: <title> | <date> | <slug> | <flyer file>  =>  live: <title> | <date> | <slug> | <flyer file>'
-- BEGIN GENERATED adoption_plan_cte (edit build_adoption_sql.py, then run it)
with recursive dump as (
  select r.row_no,
         legacy.pick(r.data, array['id']) as dump_id,
         legacy.pick(r.data, array['title']) as title,
         nullif(btrim(regexp_replace(lower(coalesce(legacy.pick(r.data, array['title']), '')), '[^[:alnum:]]+', ' ', 'g')), '') as ntitle,
         case when left(legacy.pick(r.data, array['date','event_date']), 10) ~ '^\d{4}-\d{2}-\d{2}'
              then left(legacy.pick(r.data, array['date','event_date']), 10)::date end as dt,
         legacy.pick(r.data, array['slug']) as slug,
         legacy.pick(r.data, array['flyer_url']) as flyer_raw,
         legacy.normalize_flyer_url(legacy.pick(r.data, array['flyer_url'])) as flyer_norm,
         nullif(lower(regexp_replace(regexp_replace(coalesce(coalesce(legacy.normalize_flyer_url(legacy.pick(r.data, array['flyer_url'])), legacy.pick(r.data, array['flyer_url'])), ''), '[?#].*$', ''), '^.*/', '')), '') as fkey
    from legacy.raw r
   where r.tbl = 'events' and legacy.pick(r.data, array['id']) is not null
),
live as (
  select e.id::text as live_id, e.legacy_id, e.title,
         nullif(btrim(regexp_replace(lower(coalesce(e.title, '')), '[^[:alnum:]]+', ' ', 'g')), '') as ntitle,
         e.event_date::date as dt, e.slug, e.flyer_url,
         legacy.normalize_flyer_url(e.flyer_url) as flyer_norm,
         nullif(lower(regexp_replace(regexp_replace(coalesce(coalesce(legacy.normalize_flyer_url(e.flyer_url), e.flyer_url), ''), '[?#].*$', ''), '^.*/', '')), '') as fkey
    from public.events e
),
already as (
  select d.dump_id, d.row_no, d.title as dump_title, d.dt as dump_date, d.slug as dump_slug, d.flyer_raw as dump_flyer,
         e.live_id, e.slug as live_slug, e.title as live_title, e.dt as live_date, e.flyer_url as live_flyer,
         'already_imported'::text as plan, 'legacy_id already set'::text as reason, null::text as detail
    from dump d
    join live e on e.legacy_id = d.dump_id
),
slug_pairs as (
  select d.dump_id, d.row_no, e.live_id,
         count(*) over (partition by d.slug) as n_dump_slug,
         (d.ntitle is not distinct from e.ntitle and d.dt is not distinct from e.dt) as same_td
    from dump d
    join live e on e.slug is not null and d.slug is not null and e.slug = d.slug and e.legacy_id is null
   where not exists (select 1 from already a where a.dump_id = d.dump_id)
),
slug_cand as (
  select sp.dump_id, sp.live_id, sp.row_no,
         row_number() over (partition by sp.live_id order by sp.same_td desc, sp.row_no, sp.dump_id) as rn_live,
         row_number() over (partition by sp.dump_id order by sp.same_td desc, sp.live_id) as rn_dump
    from slug_pairs sp
   where sp.n_dump_slug = 1 or sp.same_td
),
slug_hit as (
  select d.dump_id, d.row_no, d.title as dump_title, d.dt as dump_date, d.slug as dump_slug, d.flyer_raw as dump_flyer,
         e.live_id, e.slug as live_slug, e.title as live_title, e.dt as live_date, e.flyer_url as live_flyer,
         'adopt_by_slug'::text as plan, 'matched_existing_by_slug'::text as reason, null::text as detail
    from slug_cand s
    join dump d on d.dump_id = s.dump_id
    join live e on e.live_id = s.live_id
   where s.rn_live = 1 and s.rn_dump = 1
),
taken as (
  select dump_id, live_id from already
  union all select dump_id, live_id from slug_hit
),
td_cand as (
  select d.dump_id, l.live_id, d.row_no,
         count(*) over (partition by d.dump_id) as n_l,
         count(*) over (partition by l.live_id) as n_d
    from dump d
    join live l on l.legacy_id is null and (d.ntitle is not null and d.dt is not null and l.ntitle = d.ntitle and l.dt = d.dt)
   where not exists (select 1 from taken t where t.dump_id = d.dump_id)
     and not exists (select 1 from taken t where t.live_id = l.live_id)
),
td_hit as (
  select d.dump_id, d.row_no, d.title as dump_title, d.dt as dump_date, d.slug as dump_slug, d.flyer_raw as dump_flyer,
         e.live_id, e.slug as live_slug, e.title as live_title, e.dt as live_date, e.flyer_url as live_flyer,
         'adopt_by_title_date'::text as plan, 'matched_existing_by_title_date'::text as reason, null::text as detail
    from td_cand c
    join dump d on d.dump_id = c.dump_id
    join live e on e.live_id = c.live_id
   where c.n_l = 1 and c.n_d = 1
),
td_taken as (
  select dump_id, live_id from taken
  union all select dump_id, live_id from td_hit
),
fly_cand as (
  select d.dump_id, l.live_id, d.row_no,
         count(*) over (partition by d.dump_id) as n_l,
         count(*) over (partition by l.live_id) as n_d
    from dump d
    join live l on l.legacy_id is null and (d.ntitle is not null and d.dt is not null and l.ntitle = d.ntitle and l.dt = d.dt and ((d.fkey is not null and d.fkey = l.fkey) or (d.flyer_norm is not null and d.flyer_norm = l.flyer_norm)))
   where not exists (select 1 from td_taken t where t.dump_id = d.dump_id)
     and not exists (select 1 from td_taken t where t.live_id = l.live_id)
),
fly_hit as (
  select d.dump_id, d.row_no, d.title as dump_title, d.dt as dump_date, d.slug as dump_slug, d.flyer_raw as dump_flyer,
         e.live_id, e.slug as live_slug, e.title as live_title, e.dt as live_date, e.flyer_url as live_flyer,
         'adopt_by_title_date_flyer'::text as plan, 'matched_existing_by_title_date_flyer'::text as reason, null::text as detail
    from fly_cand c
    join dump d on d.dump_id = c.dump_id
    join live e on e.live_id = c.live_id
   where c.n_l = 1 and c.n_d = 1
),
fly_taken as (
  select dump_id, live_id from td_taken
  union all select dump_id, live_id from fly_hit
),
tied_keys as (
  select d.dump_id, l.live_id, d.row_no,
         row_number() over (partition by d.ntitle, d.dt, coalesce(d.fkey, '') order by d.row_no, d.dump_id) as rd,
         row_number() over (partition by l.ntitle, l.dt, coalesce(l.fkey, '') order by l.live_id) as rl
    from dump d
    join live l on l.legacy_id is null and (d.ntitle is not null and d.dt is not null and l.ntitle = d.ntitle and l.dt = d.dt and d.fkey is not null and d.fkey = l.fkey)
   where not exists (select 1 from fly_taken t where t.dump_id = d.dump_id)
     and not exists (select 1 from fly_taken t where t.live_id = l.live_id)
),
tied_hit as (
  select d.dump_id, d.row_no, d.title as dump_title, d.dt as dump_date, d.slug as dump_slug, d.flyer_raw as dump_flyer,
         e.live_id, e.slug as live_slug, e.title as live_title, e.dt as live_date, e.flyer_url as live_flyer,
         'adopt_by_title_date_tied'::text as plan, 'matched_existing_by_title_date_tied'::text as reason, null::text as detail
    from tied_keys c
    join dump d on d.dump_id = c.dump_id
    join live e on e.live_id = c.live_id
   where c.rd = c.rl
),
tied_taken as (
  select dump_id, live_id from fly_taken
  union all select dump_id, live_id from tied_hit
),
tied2_keys as (
  select d.dump_id, l.live_id, d.row_no,
         row_number() over (partition by d.ntitle, d.dt order by d.row_no, d.dump_id) as rd,
         row_number() over (partition by l.ntitle, l.dt order by l.live_id) as rl
    from dump d
    join live l on l.legacy_id is null and (d.ntitle is not null and d.dt is not null and l.ntitle = d.ntitle and l.dt = d.dt and d.fkey is null and l.fkey is null)
   where not exists (select 1 from tied_taken t where t.dump_id = d.dump_id)
     and not exists (select 1 from tied_taken t where t.live_id = l.live_id)
),
tied2_hit as (
  select d.dump_id, d.row_no, d.title as dump_title, d.dt as dump_date, d.slug as dump_slug, d.flyer_raw as dump_flyer,
         e.live_id, e.slug as live_slug, e.title as live_title, e.dt as live_date, e.flyer_url as live_flyer,
         'adopt_by_title_date_tied'::text as plan, 'matched_existing_by_title_date_tied'::text as reason, null::text as detail
    from tied2_keys c
    join dump d on d.dump_id = c.dump_id
    join live e on e.live_id = c.live_id
   where c.rd = c.rl
),
tied2_taken as (
  select dump_id, live_id from tied_taken
  union all select dump_id, live_id from tied2_hit
),
near_cand as (
  select d.dump_id, l.live_id, d.row_no,
         count(*) over (partition by d.dump_id) as n_l,
         count(*) over (partition by l.live_id) as n_d
    from dump d
    join live l on l.legacy_id is null and (d.ntitle is not null and d.dt is not null and l.dt is not null and l.ntitle = d.ntitle and abs(d.dt - l.dt) <= 3)
   where not exists (select 1 from tied2_taken t where t.dump_id = d.dump_id)
     and not exists (select 1 from tied2_taken t where t.live_id = l.live_id)
),
near_hit as (
  select d.dump_id, d.row_no, d.title as dump_title, d.dt as dump_date, d.slug as dump_slug, d.flyer_raw as dump_flyer,
         e.live_id, e.slug as live_slug, e.title as live_title, e.dt as live_date, e.flyer_url as live_flyer,
         'adopt_by_near_date'::text as plan, 'matched_existing_by_title_near_date'::text as reason, null::text as detail
    from near_cand c
    join dump d on d.dump_id = c.dump_id
    join live e on e.live_id = c.live_id
   where c.n_l = 1 and c.n_d = 1
),
near_taken as (
  select dump_id, live_id from tied2_taken
  union all select dump_id, live_id from near_hit
),
flydt_cand as (
  select d.dump_id, l.live_id, d.row_no,
         count(*) over (partition by d.dump_id) as n_l,
         count(*) over (partition by l.live_id) as n_d
    from dump d
    join live l on l.legacy_id is null and (d.fkey is not null and d.fkey = l.fkey and d.dt is not null and l.dt is not null and abs(d.dt - l.dt) <= 3)
   where not exists (select 1 from near_taken t where t.dump_id = d.dump_id)
     and not exists (select 1 from near_taken t where t.live_id = l.live_id)
),
flydt_hit as (
  select d.dump_id, d.row_no, d.title as dump_title, d.dt as dump_date, d.slug as dump_slug, d.flyer_raw as dump_flyer,
         e.live_id, e.slug as live_slug, e.title as live_title, e.dt as live_date, e.flyer_url as live_flyer,
         'adopt_by_near_date'::text as plan, 'matched_existing_by_flyer_near_date'::text as reason, null::text as detail
    from flydt_cand c
    join dump d on d.dump_id = c.dump_id
    join live e on e.live_id = c.live_id
   where c.n_l = 1 and c.n_d = 1
),
flydt_taken as (
  select dump_id, live_id from near_taken
  union all select dump_id, live_id from flydt_hit
),
left_d as (select d.* from dump d where not exists (select 1 from flydt_taken t where t.dump_id = d.dump_id)),
left_l as (select l.* from live l where l.legacy_id is null and not exists (select 1 from flydt_taken t where t.live_id = l.live_id)),
fz_cnt as (select (select count(*) from left_d) as nd, (select count(*) from left_l) as nl),
fz_pairs as (
  select d.dump_id, d.row_no, l.live_id,
         coalesce(similarity(coalesce(d.ntitle, ''), coalesce(l.ntitle, '')), 0)::numeric as sim,
         case when d.dt is null or l.dt is null then null else d.dt - l.dt end as days,
         (d.fkey is not null and d.fkey = l.fkey) as fly_eq,
         round((0.6 * coalesce(similarity(coalesce(d.ntitle, ''), coalesce(l.ntitle, '')), 0)
              + 0.25 * case when d.dt is null or l.dt is null then 0 else greatest(0, 1 - abs(d.dt - l.dt)::numeric / 30) end
              + 0.15 * case when d.fkey is not null and d.fkey = l.fkey then 1 else 0 end)::numeric, 4) as score
    from left_d d cross join left_l l cross join fz_cnt c
   where c.nd <= 25 and c.nl <= 25
),
fz_ok as (
  select p.* from fz_pairs p cross join fz_cnt c
   where p.score >= case when c.nd = c.nl then 0.15 else 0.6 end
     and (p.sim >= 0.2 or p.fly_eq)   -- never pair on date alone: needs some title similarity or the same flyer file
),
fz_greedy as (
  select 1 as step, p.dump_id, p.live_id, p.score, p.sim, p.days, array[p.dump_id] as td, array[p.live_id] as tl
    from (select * from fz_ok order by score desc, row_no, dump_id, live_id limit 1) p
  union all
  select g.step + 1, n.dump_id, n.live_id, n.score, n.sim, n.days, g.td || n.dump_id, g.tl || n.live_id
    from fz_greedy g
    cross join lateral (
      select p.* from fz_ok p
       where p.dump_id <> all (g.td) and p.live_id <> all (g.tl)
       order by p.score desc, p.row_no, p.dump_id, p.live_id limit 1) n
),
fz_hit as (
  select d.dump_id, d.row_no, d.title as dump_title, d.dt as dump_date, d.slug as dump_slug, d.flyer_raw as dump_flyer,
         e.live_id, e.slug as live_slug, e.title as live_title, e.dt as live_date, e.flyer_url as live_flyer,
         'adopt_by_fuzzy'::text as plan, 'matched_existing_by_fuzzy_title_date'::text as reason, ('score=' || g.score || ' sim=' || round(g.sim, 3) || ' days=' || coalesce(g.days::text, '?')) as detail
    from fz_greedy g
    join dump d on d.dump_id = g.dump_id
    join live e on e.live_id = g.live_id
),
plan as (
  select dump_id, row_no, dump_title, dump_date, dump_slug, dump_flyer, live_id, live_slug, live_title, live_date, live_flyer, plan, reason, detail from already
  union all select dump_id, row_no, dump_title, dump_date, dump_slug, dump_flyer, live_id, live_slug, live_title, live_date, live_flyer, plan, reason, detail from slug_hit
  union all select dump_id, row_no, dump_title, dump_date, dump_slug, dump_flyer, live_id, live_slug, live_title, live_date, live_flyer, plan, reason, detail from td_hit
  union all select dump_id, row_no, dump_title, dump_date, dump_slug, dump_flyer, live_id, live_slug, live_title, live_date, live_flyer, plan, reason, detail from fly_hit
  union all select dump_id, row_no, dump_title, dump_date, dump_slug, dump_flyer, live_id, live_slug, live_title, live_date, live_flyer, plan, reason, detail from tied_hit
  union all select dump_id, row_no, dump_title, dump_date, dump_slug, dump_flyer, live_id, live_slug, live_title, live_date, live_flyer, plan, reason, detail from tied2_hit
  union all select dump_id, row_no, dump_title, dump_date, dump_slug, dump_flyer, live_id, live_slug, live_title, live_date, live_flyer, plan, reason, detail from near_hit
  union all select dump_id, row_no, dump_title, dump_date, dump_slug, dump_flyer, live_id, live_slug, live_title, live_date, live_flyer, plan, reason, detail from flydt_hit
  union all select dump_id, row_no, dump_title, dump_date, dump_slug, dump_flyer, live_id, live_slug, live_title, live_date, live_flyer, plan, reason, detail from fz_hit
  union all
  select d.dump_id, d.row_no, d.title, d.dt, d.slug, d.flyer_raw, null::text, null::text, null::text, null::date, null::text,
         'will_insert'::text, 'no_live_row_remains'::text, null::text
    from dump d
   where not exists (select 1 from (select dump_id from already union all select dump_id from slug_hit union all select dump_id from td_hit union all select dump_id from fly_hit union all select dump_id from tied_hit union all select dump_id from tied2_hit union all select dump_id from near_hit union all select dump_id from flydt_hit union all select dump_id from fz_hit) x where x.dump_id = d.dump_id)
)
-- END GENERATED adoption_plan_cte
,
paired as (
  select p.*, dd.ntitle as d_ntitle, dd.fkey as d_fkey, ll.ntitle as l_ntitle, ll.dt as l_dt, ll.fkey as l_fkey
    from plan p
    left join dump dd on dd.dump_id = p.dump_id
    left join live ll on ll.live_id = p.live_id
),
used_live as (select live_id from plan where live_id is not null),
free_live as (select l.* from live l where l.legacy_id is null and l.live_id not in (select live_id from used_live)),
cand as (
  select p.dump_id, f.live_id, f.title as l_title, f.dt as l_dt, f.slug as l_slug, f.fkey as l_fkey,
         coalesce(similarity(coalesce(dd.ntitle, ''), coalesce(f.ntitle, '')), 0)::numeric as sim,
         case when dd.dt is null or f.dt is null then null else dd.dt - f.dt end as days,
         row_number() over (partition by p.dump_id order by coalesce(similarity(coalesce(dd.ntitle, ''), coalesce(f.ntitle, '')), 0) desc,
                            abs(coalesce(dd.dt - f.dt, 9999)), f.live_id) as rk
    from plan p
    join dump dd on dd.dump_id = p.dump_id
    cross join free_live f
   where p.plan = 'will_insert'
),
lines as (
  select 0 as grp, 0 as ord, 'SUMMARY: adopt ' || count(*) filter (where plan like 'adopt_by%') || ', insert ' || count(*) filter (where plan = 'will_insert')
         || ', already linked ' || count(*) filter (where plan = 'already_imported')
         || ' | free live rows (legacy_id null, unpaired): ' || (select count(*) from free_live)
         || ' | live ' || (select count(*) from live) || ', dump ' || (select count(*) from dump) as line
    from plan
  union all
  select 1, row_number() over (order by dump_date, dump_title),
         'WILL INSERT (no live partner): ' || coalesce(dump_title, '?') || ' | ' || coalesce(dump_date::text, '?') || ' | ' || coalesce(dump_slug, '-')
         || ' | ' || coalesce(nullif(regexp_replace(coalesce(dump_flyer, ''), '^.*/', ''), ''), '-')
    from plan where plan = 'will_insert'
  union all
  select 2, row_number() over (order by c.dump_id, c.rk),
         '   candidate ' || c.rk || ': ' || c.l_title || ' | ' || coalesce(c.l_dt::text, '?') || ' | ' || coalesce(c.l_slug, '-') || ' | ' || coalesce(c.l_fkey, '-')
         || '  (title sim ' || round(c.sim, 2) || ', days ' || coalesce(c.days::text, '?') || ', for legacy ' || left(c.dump_id, 8) || ')'
    from cand c where c.rk <= 2
  union all
  select 3, row_number() over (order by dump_date, dump_title),
         plan || ': legacy: ' || coalesce(dump_title, '?') || ' | ' || coalesce(dump_date::text, '?') || ' | ' || coalesce(dump_slug, '-') || ' | '
         || coalesce(nullif(regexp_replace(coalesce(dump_flyer, ''), '^.*/', ''), ''), '-')
         || '  =>  live: ' || coalesce(live_title, '?') || ' | ' || coalesce(live_date::text, '?') || ' | ' || coalesce(live_slug, '-')
         || ' | ' || coalesce(nullif(regexp_replace(coalesce(live_flyer, ''), '^.*/', ''), ''), '-') || coalesce('  (' || detail || ')', '')
    from plan where plan in ('adopt_by_fuzzy', 'adopt_by_near_date')
  union all
  select 4, row_number() over (order by f.dt, f.title),
         'LIVE LEFT OVER: ' || coalesce(f.title, '?') || ' | ' || coalesce(f.dt::text, '?') || ' | ' || coalesce(f.slug, '-') || ' | ' || coalesce(f.fkey, '-')
    from free_live f
  union all
  select 5, row_number() over (order by dump_date, dump_title),
         'SLUG MATCH BUT DIFFERENT TITLE/DATE: legacy: ' || coalesce(dump_title, '?') || ' | ' || coalesce(dump_date::text, '?') || ' | ' || coalesce(dump_slug, '-')
         || '  =>  live: ' || coalesce(live_title, '?') || ' | ' || coalesce(live_date::text, '?') || ' | ' || coalesce(live_slug, '-')
    from paired
   where plan = 'adopt_by_slug' and (d_ntitle is distinct from l_ntitle or dump_date is distinct from l_dt)
)
select line from lines order by grp, ord;
