-- UNDO for step 5 (only if you want them back). Puts back the status and hidden flag each event had before.
select e.id, e.title, public.restore_event(e.id) as done
  from public.events e
 where e.legacy_id in ('05fb8468-9971-4b7a-9101-92e97f046105', 'a2ab16ff-a8b1-4269-b4d0-aebb0998d3f1', '13c44e38-58e0-460b-9b1e-6107f8988d82',
                       'fe1320a6-706a-4c54-8847-5fa265ddb8cf', 'c46dac89-7bbb-4bed-9d92-22a756467ec1')
   and e.removed_at is not null;
-- Expected: 5 rows; afterwards removed_at is empty again for all 5.
