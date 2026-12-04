-- Preview of how 15_load_legacy_events.sql will treat each staged dump event. Creates legacy.skipped_events if missing; otherwise writes nothing.
-- Run AFTER 00_legacy_schema.sql + the staging parts, BEFORE 15. Works in the Supabase SQL editor: one query, one result set.
-- The FIRST COLUMN (summary) is one line with every count, so it is enough to copy that one cell. Rows come out
-- will_insert first, then the fuzzy / near-date matches, then the rest.
--
-- plan: already_imported | adopt_by_slug | adopt_by_title_date | adopt_by_title_date_flyer | adopt_by_title_date_tied
--       | adopt_by_near_date | adopt_by_fuzzy | will_insert
-- Good result: will_insert = 0 and will_adopt_total = 370. Anything under adopt_by_fuzzy deserves a glance (see detail).
-- If will_insert is not 0, run 27_diagnose_unloaded.sql (and 27b_load_unloaded_events.sql to finish the load), then re-run this file.
-- Rows already on legacy.skipped_events (13b collisions, or 27b skips) are not counted as will_insert.
-- The skip table is created by 13; this is a no-op if it already exists, so 14 still runs on its own.
create table if not exists legacy.skipped_events (
  id bigserial primary key, skipped_at timestamptz not null default now(), batch_id text,
  legacy_id text, title text, event_date text, reason text, detail text);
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
         and not exists (select 1 from legacy.skipped_events k where k.legacy_id = legacy.pick(r.data, array['id']))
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
counts as (
  select
    (select count(*) from public.events) as live_events,
    (select count(*) from public.events where legacy_id is not null) as live_already_imported,
    (select count(*) from public.events where legacy_id is null) as live_without_legacy_id,
    (select count(*) from dump) as staged_from_dump,
    count(*) filter (where plan = 'already_imported') as already_imported,
    count(*) filter (where plan = 'adopt_by_slug') as adopt_by_slug,
    count(*) filter (where plan = 'adopt_by_title_date') as adopt_by_title_date,
    count(*) filter (where plan = 'adopt_by_title_date_flyer') as adopt_by_title_date_flyer,
    count(*) filter (where plan = 'adopt_by_title_date_tied') as adopt_by_title_date_tied,
    count(*) filter (where plan = 'adopt_by_near_date') as adopt_by_near_date,
    count(*) filter (where plan = 'adopt_by_fuzzy') as adopt_by_fuzzy,
    count(*) filter (where plan like 'adopt_by%') as will_adopt_total,
    count(*) filter (where plan = 'will_insert') as will_insert
  from plan
)
select 'adopt ' || c.will_adopt_total || ' / insert ' || c.will_insert || ' | slug ' || c.adopt_by_slug || ', title+date ' || c.adopt_by_title_date
         || ', +flyer ' || c.adopt_by_title_date_flyer || ', tied ' || c.adopt_by_title_date_tied || ', near-date ' || c.adopt_by_near_date
         || ', fuzzy ' || c.adopt_by_fuzzy || ' | live ' || c.live_events || ', already linked ' || c.live_already_imported
         || ', dump ' || c.staged_from_dump as summary,
       c.will_adopt_total, c.will_insert, c.adopt_by_slug, c.adopt_by_title_date, c.adopt_by_title_date_flyer, c.adopt_by_title_date_tied,
       c.adopt_by_near_date, c.adopt_by_fuzzy, c.live_events, c.live_already_imported, c.live_without_legacy_id, c.staged_from_dump, c.already_imported,
       p.plan, p.reason, p.detail, p.dump_id as dump_legacy_id, p.dump_title, p.dump_date, p.dump_slug,
       p.live_id, p.live_title, p.live_date, p.live_slug
  from counts c
  cross join plan p
 order by case p.plan
            when 'will_insert' then 0
            when 'adopt_by_fuzzy' then 1
            when 'adopt_by_near_date' then 2
            when 'adopt_by_title_date_tied' then 3
            when 'adopt_by_title_date_flyer' then 4
            when 'adopt_by_title_date' then 5
            when 'adopt_by_slug' then 6
            else 7
          end,
          p.dump_date, p.dump_title, p.dump_id;
