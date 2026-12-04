-- Read-only pre-check. Run AFTER 00_legacy_schema.sql + the staging parts, BEFORE 15_load_legacy_events.sql.
-- Writes nothing. Works in the Supabase SQL editor (one query, one result row).
with ov as (
  select e.legacy_id as live_leg, legacy.pick(r.data, array['id']) as dump_leg
    from public.events e
    join legacy.raw r on r.tbl = 'events' and e.slug is not null and e.slug = legacy.pick(r.data, array['slug'])
)
select
  (select count(*) from public.events)                              as live_events,
  (select count(*) from public.events where legacy_id is not null)  as already_imported,
  (select count(*) from public.events where legacy_id is null)      as live_without_legacy_id,
  (select count(*) from legacy.raw where tbl = 'events')            as staged_from_dump,
  (select count(*) from ov where live_leg is null)                  as slug_overlap_will_be_adopted,
  (select count(*) from ov where live_leg is not null and live_leg is distinct from dump_leg) as slug_overlap_will_be_renamed,
  (select count(*) from ov where live_leg = dump_leg)               as slug_already_linked,
  (select string_agg(conname, ', ') from pg_constraint
    where conrelid = 'public.events'::regclass and contype = 'u')   as unique_constraints;
