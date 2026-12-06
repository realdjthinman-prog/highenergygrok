-- Soft-removes the 5 never-approved original events (3 requested, 2 denied) with remove_event.
-- Safe without a preview: only these 5 legacy_ids, only if still requested/denied and not already removed.
-- The result cell always prints a count and the titles that were removed (or 0 if they were never migrated,
-- already removed, or later approved). Each removal writes an admin_audit_log row.
-- Reversible: 05b_restore_unapproved.sql.
with ids as (
  select unnest(array[
    '05fb8468-9971-4b7a-9101-92e97f046105',
    'a2ab16ff-a8b1-4269-b4d0-aebb0998d3f1',
    '13c44e38-58e0-460b-9b1e-6107f8988d82',
    'fe1320a6-706a-4c54-8847-5fa265ddb8cf',
    'c46dac89-7bbb-4bed-9d92-22a756467ec1'
  ]::text[]) as legacy_id
),
targets as (
  select e.id, e.legacy_id, e.title, e.event_date, e.main_page_status::text as main_page_status
    from public.events e join ids using (legacy_id)
   where e.main_page_status::text in ('requested', 'denied')
     and e.removed_at is null
),
done as (
  select t.*, public.remove_event(t.id) as applied from targets t
)
select
  (select count(*) from done) as removed,
  (select count(*) from public.events e join ids using (legacy_id) where e.removed_at is not null) as now_removed,
  (select count(*) from public.events e join ids using (legacy_id)) as found,
  (select coalesce(jsonb_agg(jsonb_build_object(
            'id', id, 'legacy_id', legacy_id, 'title', title,
            'event_date', event_date, 'main_page_status', main_page_status) order by event_date), '[]'::jsonb)
     from done) as events;
-- Expected (first run, all 5 still in live as requested/denied): removed 5, now_removed 5, found 5,
--   events = THE LAGOS Party, JERK X JOLLOF DETROIT, Corona Chicken & Beats Sunset Party,
--            TROPICAL FRIDAY Pajama Party, GOOD VYBZ ONLY THE OFFICIAL CANCER SZN.
-- Second run: removed 0, now_removed 5, found 5, events [].
-- found 0 = they were never migrated: nothing changed, skip the restore paste too.
