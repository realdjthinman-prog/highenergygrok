-- Read-only. One text column. Changes nothing.
-- Run AFTER 15 if 14_precheck_live_events.sql still says will_insert / "insert N" with N > 0.
-- Lists every staged event that 14 would still insert (its legacy_id is not on a live row) and the likely reason
-- 15 did not load it (slug already taken, same date + title, same flyer, 15 logged an error, or already archived).
-- The SQL editor shows only the last result and the first few columns: copy the one cell.
with dump as (
  select legacy.pick(r.data, array['id']) as dump_id,
         legacy.pick(r.data, array['title']) as title,
         left(legacy.pick(r.data, array['date','event_date']), 10) as d,
         legacy.pick(r.data, array['slug']) as slug,
         lower(regexp_replace(regexp_replace(coalesce(legacy.normalize_flyer_url(legacy.pick(r.data, array['flyer_url'])), legacy.pick(r.data, array['flyer_url']), ''), '[?#].*$', ''), '^.*/', '')) as fly,
         left(regexp_replace(lower(coalesce(legacy.pick(r.data, array['title']), '')), '[^a-z0-9]', '', 'g'), 12) as tkey
    from legacy.raw r
   where r.tbl = 'events' and legacy.pick(r.data, array['id']) is not null
     and not exists (select 1 from public.events e where e.legacy_id = legacy.pick(r.data, array['id']))
),
line as (
  select d.d || '  ' || left(coalesce(d.title, ''), 48)
      || '  id=' || d.dump_id
      || '  slug=' || coalesce(d.slug, '(none)')
      || E'\n  reason: ' || concat_ws('; ',
           case when err.message is not null
                then '15 logged: ' || coalesce(err.constraint_name || ' — ', '') || left(err.message, 180)
                    || coalesce(' (' || left(err.detail, 120) || ')', '') end,
           case when s.slug is not null
                then 'slug already used by live ' || left(s.id::text, 8)
                    || ' (“' || left(coalesce(s.title, ''), 32) || '” ' || left(s.event_date::text, 10)
                    || ', legacy_id=' || coalesce(left(s.legacy_id, 8), 'null') || ')' end,
           case when t.id is not null
                then 'same date+title as live ' || left(t.id::text, 8)
                    || ' (“' || left(coalesce(t.title, ''), 32) || '”, legacy_id=' || coalesce(left(t.legacy_id, 8), 'null') || ')' end,
           case when p.id is not null and p.id is distinct from t.id
                then 'same date + title start as live ' || left(p.id::text, 8)
                    || ' (“' || left(coalesce(p.title, ''), 32) || '”, legacy_id=' || coalesce(left(p.legacy_id, 8), 'null') || ')' end,
           case when f.id is not null
                then 'same flyer file as live ' || left(f.id::text, 8)
                    || ' (“' || left(coalesce(f.title, ''), 32) || '” ' || left(f.event_date::text, 10) || ')' end,
           case when exists (select 1 from public.removed_event_copies x where x.legacy_id = d.dump_id)
                then 'this id was archived by the copy-removal (should not be re-inserted)' end,
           case when exists (select 1 from legacy.skipped_events k where k.legacy_id = d.dump_id)
                then 'already on legacy.skipped_events' end,
           case when err.message is null and s.slug is null and t.id is null and p.id is null and f.id is null
                 and not exists (select 1 from public.removed_event_copies x where x.legacy_id = d.dump_id)
                 and not exists (select 1 from legacy.skipped_events k where k.legacy_id = d.dump_id)
                then 'no live conflict found; 15 may have hit a different error (re-run 27b_load_unloaded_events.sql)' end
         ) as txt
    from dump d
    left join lateral (
      select e.id, e.title, e.event_date, e.legacy_id, e.slug from public.events e
       where d.slug is not null and e.slug is not null and e.slug = d.slug limit 1
    ) s on true
    left join lateral (
      select e.id, e.title, e.legacy_id from public.events e
       where d.d ~ '^\d{4}-\d{2}-\d{2}' and e.event_date::date = d.d::date
         and lower(btrim(regexp_replace(coalesce(e.title, ''), '[^[:alnum:]]+', ' ', 'g')))
           = lower(btrim(regexp_replace(coalesce(d.title, ''), '[^[:alnum:]]+', ' ', 'g')))
       limit 1
    ) t on true
    left join lateral (
      select e.id, e.title, e.legacy_id from public.events e
       where d.d ~ '^\d{4}-\d{2}-\d{2}' and e.event_date::date = d.d::date and d.tkey <> ''
         and left(regexp_replace(lower(coalesce(e.title, '')), '[^a-z0-9]', '', 'g'), 12) = d.tkey
       limit 1
    ) p on true
    left join lateral (
      select e.id, e.title, e.event_date from public.events e
       where d.fly <> '' and lower(regexp_replace(regexp_replace(coalesce(legacy.normalize_flyer_url(e.flyer_url), e.flyer_url, ''), '[?#].*$', ''), '^.*/', '')) = d.fly
       limit 1
    ) f on true
    left join lateral (
      select i.message, i.detail, i.constraint_name
        from legacy.import_errors i
       where i.tbl = 'events' and i.legacy_id = d.dump_id and i.stage in ('insert', 'adopt')
       order by i.occurred_at desc nulls last
       limit 1
    ) err on true
)
select 'unloaded: ' || (select count(*) from dump)
    || case when exists (select 1 from information_schema.columns where table_schema='legacy' and table_name='import_errors')
            then '; 15 insert/adopt errors: ' || (select count(*) from legacy.import_errors where tbl='events' and stage in ('insert','adopt'))
            else '' end
    || E'\n' || coalesce((select string_agg(txt, E'\n' order by txt) from line), '(none — 14 should now say insert 0)')
  as unloaded_events;
