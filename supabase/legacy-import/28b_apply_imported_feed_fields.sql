-- IDEMPOTENT. Copies main_page_status (and status, if blank) from the staged production export onto
-- imported events the feed is hiding because those fields were never set (null, or the live default
-- 'private'). Does not touch rows archived by copy-removal, and does not change an already-adopted
-- row that already has a non-default main_page_status (the 5 not-approved and the hidden events stay as they are).
-- After a successful run the feed check should show about: shown 287 | cards: 1 upcoming + 286 past.
-- Safe to re-run. One text cell.
with staged as (
  select legacy.pick(r.data, array['id']) as legacy_id,
         nullif(btrim(legacy.pick(r.data, array['main_page_status'])), '') as mps,
         nullif(btrim(legacy.pick(r.data, array['status'])), '') as st
    from legacy.raw r
   where r.tbl = 'events' and legacy.pick(r.data, array['id']) is not null
),
picked as (
  select e.id, e.legacy_id, s.mps, s.st
    from public.events e
    join staged s on s.legacy_id = e.legacy_id
   where s.mps is not null
     and (to_regclass('public.removed_event_copies') is null
          or not exists (select 1 from public.removed_event_copies x where x.legacy_id = e.legacy_id))
     and (
       e.main_page_status is null
       or (
         e.main_page_status::text = 'private'
         and s.mps is distinct from 'private'
         and (to_jsonb(e)->>'inserted_via') = 'legacy'
       )
     )
),
upd as (
  update public.events e
     set main_page_status = p.mps,
         status = case when e.status is null or btrim(e.status) = '' then coalesce(p.st, 'active') else e.status end
    from picked p
   where e.id = p.id
  returning e.legacy_id, e.title, e.event_date, e.main_page_status::text as mps
)
select 'updated: ' || (select count(*) from upd)
    || '; still missing: ' || ((select count(*) from picked) - (select count(*) from upd))
    || E'\nBEST OF THE BEST: ' || coalesce((
         select 'main_page_status=' || coalesce(mps, '(null)') || '  in_feed='
             || case when mps = 'approved' then 'yes' else 'no' end
           from upd
          where legacy_id = '6490ff8c-7416-47a1-9c7b-747d0e8ce363'
             or title ilike 'BEST OF THE BEST 2026%'
          limit 1
       ), (
         select 'main_page_status=' || coalesce(e.main_page_status::text, '(null)')
             || '  in_feed=' || case when e.main_page_status::text = 'approved'
                                       and coalesce(e.is_hidden,false) = false
                                       and coalesce(e.is_discontinued,false) = false
                                       and (e.status is null or e.status = 'active'
                                            or e.status in ('cancelled','postponed'))
                                     then 'yes' else 'no' end
           from public.events e
          where e.legacy_id = '6490ff8c-7416-47a1-9c7b-747d0e8ce363'
             or e.title ilike 'BEST OF THE BEST 2026%'
          order by e.event_date desc nulls last
          limit 1
       ), '(not on live)')
  as result;
