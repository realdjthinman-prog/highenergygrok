-- Read-only preview of how 15_load_legacy_events.sql will treat each staged dump event.
-- Run AFTER 00_legacy_schema.sql + the staging parts, BEFORE 15. Writes nothing.
-- Works in the Supabase SQL editor: one query, one result set. Every row repeats the count columns, so you can
-- still see the totals if the editor only shows the first row. Rows that will be inserted or adopted by title+date
-- are listed first.
--
-- plan: already_imported | adopt_by_slug | adopt_by_title_date | adopt_by_title_date_flyer | adopt_by_title_date_tied | will_insert
-- If will_insert is 0 and will_adopt_total equals staged_from_dump (370), step 7 will only link existing events.
with 
dump as (
  select r.row_no,
         legacy.pick(r.data, array['id']) as dump_id,
         legacy.pick(r.data, array['title']) as title,
         nullif(btrim(regexp_replace(lower(coalesce(legacy.pick(r.data, array['title']), '')), '[^[:alnum:]]+', ' ', 'g')), '') as ntitle,
         case when left(legacy.pick(r.data, array['date','event_date']), 10) ~ '^\d{4}-\d{2}-\d{2}'
              then left(legacy.pick(r.data, array['date','event_date']), 10)::date end as dt,
         legacy.pick(r.data, array['slug']) as slug,
         legacy.pick(r.data, array['flyer_url']) as flyer_raw,
         legacy.normalize_flyer_url(legacy.pick(r.data, array['flyer_url'])) as flyer_norm,
         nullif(lower(regexp_replace(regexp_replace(coalesce(legacy.normalize_flyer_url(legacy.pick(r.data, array['flyer_url'])), legacy.pick(r.data, array['flyer_url']), ''), '[?#].*$', ''), '^.*/', '')), '') as fkey
    from legacy.raw r
   where r.tbl = 'events' and legacy.pick(r.data, array['id']) is not null
),
live as (
  select e.id::text as live_id, e.legacy_id, e.title,
         nullif(btrim(regexp_replace(lower(coalesce(e.title, '')), '[^[:alnum:]]+', ' ', 'g')), '') as ntitle,
         e.event_date as dt, e.slug, e.flyer_url,
         legacy.normalize_flyer_url(e.flyer_url) as flyer_norm,
         nullif(lower(regexp_replace(regexp_replace(coalesce(legacy.normalize_flyer_url(e.flyer_url), e.flyer_url, ''), '[?#].*$', ''), '^.*/', '')), '') as fkey
    from public.events e
),
already as (
  select d.dump_id, d.row_no, d.title as dump_title, d.dt as dump_date, d.slug as dump_slug, d.flyer_raw as dump_flyer,
         e.live_id, e.slug as live_slug, e.title as live_title, e.flyer_url as live_flyer,
         'already_imported'::text as plan, 'legacy_id already set'::text as reason
    from dump d
    join live e on e.legacy_id = d.dump_id
),
slug_cand as (
  select d.dump_id, e.live_id, d.row_no,
         row_number() over (partition by e.live_id order by d.row_no, d.dump_id) as rn_live,
         row_number() over (partition by d.dump_id order by e.live_id) as rn_dump
    from dump d
    join live e on e.slug is not null and d.slug is not null and e.slug = d.slug and e.legacy_id is null
   where not exists (select 1 from already a where a.dump_id = d.dump_id)
),
slug_hit as (
  select d.dump_id, d.row_no, d.title as dump_title, d.dt as dump_date, d.slug as dump_slug, d.flyer_raw as dump_flyer,
         e.live_id, e.slug as live_slug, e.title as live_title, e.flyer_url as live_flyer,
         'adopt_by_slug'::text as plan, 'matched_existing_by_slug'::text as reason
    from slug_cand s
    join dump d on d.dump_id = s.dump_id
    join live e on e.live_id = s.live_id
   where s.rn_live = 1 and s.rn_dump = 1
),
taken as (
  select dump_id, live_id from already
  union all
  select dump_id, live_id from slug_hit
),
td_cand as (
  select d.dump_id, l.live_id, d.row_no,
         count(*) over (partition by d.dump_id) as n_l,
         count(*) over (partition by l.live_id) as n_d
    from dump d
    join live l on l.legacy_id is null
     and d.ntitle is not null and d.dt is not null
     and l.ntitle = d.ntitle and l.dt = d.dt
   where not exists (select 1 from taken t where t.dump_id = d.dump_id)
     and not exists (select 1 from taken t where t.live_id = l.live_id)
),
td_hit as (
  select d.dump_id, d.row_no, d.title as dump_title, d.dt as dump_date, d.slug as dump_slug, d.flyer_raw as dump_flyer,
         e.live_id, e.slug as live_slug, e.title as live_title, e.flyer_url as live_flyer,
         'adopt_by_title_date'::text as plan, 'matched_existing_by_title_date'::text as reason
    from td_cand c
    join dump d on d.dump_id = c.dump_id
    join live e on e.live_id = c.live_id
   where c.n_l = 1 and c.n_d = 1
),
taken2 as (
  select dump_id, live_id from taken
  union all
  select dump_id, live_id from td_hit
),
fly_cand as (
  select d.dump_id, l.live_id, d.row_no,
         count(*) over (partition by d.dump_id) as n_l,
         count(*) over (partition by l.live_id) as n_d
    from dump d
    join live l on l.legacy_id is null
     and d.ntitle is not null and d.dt is not null
     and l.ntitle = d.ntitle and l.dt = d.dt
     and (
          (d.fkey is not null and d.fkey = l.fkey)
       or (d.flyer_norm is not null and l.flyer_norm is not null and d.flyer_norm = l.flyer_norm)
     )
   where not exists (select 1 from taken2 t where t.dump_id = d.dump_id)
     and not exists (select 1 from taken2 t where t.live_id = l.live_id)
),
fly_hit as (
  select d.dump_id, d.row_no, d.title as dump_title, d.dt as dump_date, d.slug as dump_slug, d.flyer_raw as dump_flyer,
         e.live_id, e.slug as live_slug, e.title as live_title, e.flyer_url as live_flyer,
         'adopt_by_title_date_flyer'::text as plan, 'matched_existing_by_title_date_flyer'::text as reason
    from fly_cand c
    join dump d on d.dump_id = c.dump_id
    join live e on e.live_id = c.live_id
   where c.n_l = 1 and c.n_d = 1
),
taken3 as (
  select dump_id, live_id from taken2
  union all
  select dump_id, live_id from fly_hit
),
tied_keys as (
  select d.dump_id, l.live_id, d.row_no,
         row_number() over (partition by d.ntitle, d.dt, coalesce(d.fkey, '') order by d.row_no, d.dump_id) as rd,
         row_number() over (partition by l.ntitle, l.dt, coalesce(l.fkey, '') order by l.live_id) as rl
    from dump d
    join live l on l.legacy_id is null
     and d.ntitle is not null and d.dt is not null
     and l.ntitle = d.ntitle and l.dt = d.dt
     and d.fkey is not null and d.fkey = l.fkey
   where not exists (select 1 from taken3 t where t.dump_id = d.dump_id)
     and not exists (select 1 from taken3 t where t.live_id = l.live_id)
),
tied_hit as (
  select d.dump_id, d.row_no, d.title as dump_title, d.dt as dump_date, d.slug as dump_slug, d.flyer_raw as dump_flyer,
         e.live_id, e.slug as live_slug, e.title as live_title, e.flyer_url as live_flyer,
         'adopt_by_title_date_tied'::text as plan, 'matched_existing_by_title_date_tied'::text as reason
    from tied_keys c
    join dump d on d.dump_id = c.dump_id
    join live e on e.live_id = c.live_id
   where c.rd = c.rl
),
taken4 as (
  select dump_id, live_id from taken3
  union all
  select dump_id, live_id from tied_hit
),
tied_td as (
  select d.dump_id, l.live_id, d.row_no,
         row_number() over (partition by d.ntitle, d.dt order by d.row_no, d.dump_id) as rd,
         row_number() over (partition by l.ntitle, l.dt order by l.live_id) as rl
    from dump d
    join live l on l.legacy_id is null
     and d.ntitle is not null and d.dt is not null
     and l.ntitle = d.ntitle and l.dt = d.dt
     and d.fkey is null and l.fkey is null
   where not exists (select 1 from taken4 t where t.dump_id = d.dump_id)
     and not exists (select 1 from taken4 t where t.live_id = l.live_id)
),
tied_td_hit as (
  select d.dump_id, d.row_no, d.title as dump_title, d.dt as dump_date, d.slug as dump_slug, d.flyer_raw as dump_flyer,
         e.live_id, e.slug as live_slug, e.title as live_title, e.flyer_url as live_flyer,
         'adopt_by_title_date_tied'::text as plan, 'matched_existing_by_title_date_tied'::text as reason
    from tied_td c
    join dump d on d.dump_id = c.dump_id
    join live e on e.live_id = c.live_id
   where c.rd = c.rl
),
plan as (
  select * from already
  union all select * from slug_hit
  union all select * from td_hit
  union all select * from fly_hit
  union all select * from tied_hit
  union all select * from tied_td_hit
  union all
  select d.dump_id, d.row_no, d.title, d.dt, d.slug, d.flyer_raw,
         null::text, null::text, null::text, null::text,
         'will_insert'::text, 'no_live_row_remains'::text
    from dump d
   where not exists (select 1 from taken4 t where t.dump_id = d.dump_id)
     and not exists (select 1 from tied_td_hit h where h.dump_id = d.dump_id)
)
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
    count(*) filter (where plan like 'adopt_by%') as will_adopt_total,
    count(*) filter (where plan = 'will_insert') as will_insert
  from plan
)
select c.live_events, c.live_already_imported, c.live_without_legacy_id, c.staged_from_dump,
       c.already_imported, c.adopt_by_slug, c.adopt_by_title_date, c.adopt_by_title_date_flyer,
       c.adopt_by_title_date_tied, c.will_adopt_total, c.will_insert,
       p.plan, p.reason, p.dump_id as dump_legacy_id, p.dump_title, p.dump_date, p.dump_slug,
       p.live_id, p.live_title, p.live_slug
  from counts c
  cross join plan p
 order by case p.plan
            when 'will_insert' then 0
            when 'adopt_by_title_date_tied' then 1
            when 'adopt_by_title_date_flyer' then 2
            when 'adopt_by_title_date' then 3
            when 'adopt_by_slug' then 4
            else 5
          end,
          p.dump_date, p.dump_title, p.dump_id;
