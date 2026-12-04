-- Read-only. One text cell. Run if the feed check is short by the newly imported events
-- (e.g. total 301 but shown 240, 0 upcoming). The SQL editor shows only the last result: copy the cell.
-- Counts staged-on-live rows by each feed condition and prints BEST OF THE BEST 2026.
with cols as (
  select c.data_type, c.udt_name, c.is_nullable, c.column_default
    from information_schema.columns c
   where c.table_schema = 'public' and c.table_name = 'events' and c.column_name = 'main_page_status'
),
has_via as (
  select exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'events' and column_name = 'inserted_via') as yes
),
staged as (
  select e.id, e.legacy_id, e.title, e.slug, e.status,
         e.is_hidden, e.is_discontinued, e.main_page_status::text as mps,
         to_jsonb(e)->>'inserted_via' as inserted_via,
         case when pg_typeof(e.event_date)::text in ('date') then e.event_date::date
              when e.event_date is not null then left(e.event_date::text, 10)::date
         end as d
    from public.events e
    join legacy.raw r on r.tbl = 'events' and e.legacy_id = legacy.pick(r.data, array['id'])
),
imported as (
  -- Fresh 15 / 27b / 27c inserts, plus any staged row still missing an approval value.
  select s.* from staged s
   where s.inserted_via = 'legacy'
      or s.mps is null
),
feed as (
  select s.*,
         (coalesce(s.is_hidden, false) = false) as pass_hidden,
         (coalesce(s.is_discontinued, false) = false) as pass_disc,
         (s.mps is not distinct from 'approved') as pass_approved,
         (s.status is null or s.status = 'active'
           or (s.status in ('cancelled','postponed'))) as pass_status
    from staged s
),
gap as (
  select * from feed
   where not (pass_hidden and pass_disc and pass_approved and pass_status)
),
botb as (
  select * from staged
   where legacy_id = '6490ff8c-7416-47a1-9c7b-747d0e8ce363'
      or title ilike 'BEST OF THE BEST 2026%'
   order by d desc nulls last
   limit 1
),
mps_counts as (
  select coalesce(mps, '(null)') as k, count(*) as n from imported group by 1
),
st_counts as (
  select coalesce(status, '(null)') as k, count(*) as n from imported group by 1
)
select 'column main_page_status: ' || (select udt_name || ', nullable=' || is_nullable
        || ', default=' || coalesce(column_default, '(none)') from cols)
    || E'\nimported / still-gapped rows: ' || (select count(*) from imported)
    || E'\n  main_page_status: ' || coalesce((select string_agg(k || ' ' || n, ', ' order by n desc, k) from mps_counts), '(none)')
    || E'\n  status: ' || coalesce((select string_agg(k || ' ' || n, ', ' order by n desc, k) from st_counts), '(none)')
    || E'\n  hidden ' || (select count(*) from imported where is_hidden is true)
    || ', discontinued ' || (select count(*) from imported where is_discontinued is true)
    || E'\n  pass hidden ' || (select count(*) from imported i join feed f on f.id = i.id where f.pass_hidden)
    || ' | pass discontinued ' || (select count(*) from imported i join feed f on f.id = i.id where f.pass_disc)
    || ' | pass approved ' || (select count(*) from imported i join feed f on f.id = i.id where f.pass_approved)
    || ' | pass status ' || (select count(*) from imported i join feed f on f.id = i.id where f.pass_status)
    || ' | in feed ' || (select count(*) from imported i join feed f on f.id = i.id
                          where f.pass_hidden and f.pass_disc and f.pass_approved and f.pass_status)
    || E'\nstaged-on-live: ' || (select count(*) from staged)
    || ' | of those excluded from feed: ' || (select count(*) from gap)
    || E'\n  excluded reasons: main_page_status null ' || (select count(*) from gap where mps is null)
    || ' | not approved ' || (select count(*) from gap where mps is not null and mps <> 'approved')
    || ' | hidden ' || (select count(*) from gap where is_hidden is true)
    || ' | discontinued ' || (select count(*) from gap where is_discontinued is true)
    || ' | status ' || (select count(*) from gap where not (status is null or status = 'active' or status in ('cancelled','postponed')))
    || E'\nBEST OF THE BEST: ' || coalesce((
         select coalesce(title, '(no title)') || '  date=' || coalesce(d::text, '(null)')
             || '  slug=' || coalesce(slug, '(none)')
             || '  main_page_status=' || coalesce(mps, '(null)')
             || '  status=' || coalesce(status, '(null)')
             || '  hidden=' || case when is_hidden is true then 't' when is_hidden is false then 'f' else '(null)' end
             || '  discontinued=' || case when is_discontinued is true then 't' when is_discontinued is false then 'f' else '(null)' end
             || '  in_feed=' || case when mps = 'approved'
                                       and coalesce(is_hidden,false) = false
                                       and coalesce(is_discontinued,false) = false
                                       and (status is null or status = 'active' or status in ('cancelled','postponed'))
                                     then 'yes' else 'no' end
           from botb
       ), '(not on live)')
  as imported_feed;
