-- Read-only pre-check to run AFTER 00_legacy_schema.sql + the staging parts, and BEFORE 15_load_legacy_events.sql.
-- Safe to re-run; it writes nothing. Paste the whole file and send the result sets to the bot if anything looks unexpected.
--
-- It shows how many events are already on the live site, how many slugs already overlap with the dump (those will be
-- adopted if legacy_id is still null, or given a new slug if legacy_id is set to a different event), and which unique
-- constraints exist on public.events.

\echo '== live events vs the staged dump =='
select
  (select count(*) from public.events) as live_events,
  (select count(*) from public.events where legacy_id is not null) as already_imported,
  (select count(*) from public.events where legacy_id is null) as live_without_legacy_id,
  (select count(*) from legacy.raw where tbl = 'events') as staged_from_dump,
  (select count(*) from public.events e
    where e.legacy_id is not null
      and exists (select 1 from legacy.raw r where r.tbl = 'events' and legacy.pick(r.data, array['id']) = e.legacy_id)
  ) as already_imported_from_this_dump;

\echo '== slug overlaps (only listed when public.events has a slug column) =='
do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema='public' and table_name='events' and column_name='slug') then
    raise notice 'public.events has no slug column: no slug overlaps to report';
    return;
  end if;
end $$;

select
  count(*) filter (where e.legacy_id is null) as slug_overlap_unimported_will_be_adopted,
  count(*) filter (where e.legacy_id is not null and e.legacy_id is distinct from legacy.pick(r.data, array['id'])) as slug_overlap_different_legacy_id_will_be_renamed,
  count(*) filter (where e.legacy_id is not null and e.legacy_id = legacy.pick(r.data, array['id'])) as slug_already_matched_to_the_same_event
from public.events e
join legacy.raw r on r.tbl = 'events' and e.slug is not null and e.slug = legacy.pick(r.data, array['slug'])
where exists (select 1 from information_schema.columns where table_schema='public' and table_name='events' and column_name='slug');

select e.id::text as live_id, e.slug, e.legacy_id as live_legacy_id, e.title as live_title,
       legacy.pick(r.data, array['id']) as dump_legacy_id, legacy.pick(r.data, array['title']) as dump_title,
       case
         when e.legacy_id is null then 'will_adopt'
         when e.legacy_id = legacy.pick(r.data, array['id']) then 'already_linked'
         else 'will_rename_incoming_slug'
       end as plan
from public.events e
join legacy.raw r on r.tbl = 'events' and e.slug is not null and e.slug = legacy.pick(r.data, array['slug'])
where exists (select 1 from information_schema.columns where table_schema='public' and table_name='events' and column_name='slug')
order by e.slug;

\echo '== unique constraints and unique indexes on public.events =='
select conname as name, pg_get_constraintdef(oid) as def, 'constraint' as kind
  from pg_constraint
 where conrelid = 'public.events'::regclass and contype in ('u', 'p')
union all
select i.relname, pg_get_indexdef(i.oid), 'unique_index'
  from pg_index x join pg_class i on i.oid = x.indexrelid
 where x.indrelid = 'public.events'::regclass and x.indisunique
   and not exists (select 1 from pg_constraint c where c.conindid = i.oid)
order by 3, 1;
