-- STEP 4 (preview, changes nothing). The 5 original events that were never approved for the main page
-- (3 "requested", 2 "denied"). Matched by legacy_id = the original event id.
select e.id, e.legacy_id, e.title, e.event_date, e.main_page_status::text as main_page_status, e.status, e.removed_at, e.owner_id
  from public.events e
 where e.legacy_id in ('05fb8468-9971-4b7a-9101-92e97f046105', 'a2ab16ff-a8b1-4269-b4d0-aebb0998d3f1', '13c44e38-58e0-460b-9b1e-6107f8988d82',
                       'fe1320a6-706a-4c54-8847-5fa265ddb8cf', 'c46dac89-7bbb-4bed-9d92-22a756467ec1')
 order by e.main_page_status::text, e.event_date;
-- Expected: 5 rows, removed_at empty:
--   requested  GOOD VYBZ ONLY THE OFFICIAL CANCER SZN (2026-06-27), JERK X JOLLOF DETROIT (2025-07-04), THE LAGOS Party (2025-06-20)
--   denied     Corona Chicken & Beats Sunset Party (2026-02-28), TROPICAL FRIDAY Pajama Party (2026-04-24)
-- 0 rows = they were never migrated: skip steps 5 and the restore paste.
