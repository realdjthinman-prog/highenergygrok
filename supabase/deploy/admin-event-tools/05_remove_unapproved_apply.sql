-- STEP 5. Soft-removes the 5 never-approved events with remove_event (reversible: 05b_restore_unapproved.sql).
-- Only rows still requested/denied and not already removed are touched. Each removal writes an admin_audit_log row.
select e.id, e.title, public.remove_event(e.id) as done
  from public.events e
 where e.legacy_id in ('05fb8468-9971-4b7a-9101-92e97f046105', 'a2ab16ff-a8b1-4269-b4d0-aebb0998d3f1', '13c44e38-58e0-460b-9b1e-6107f8988d82',
                       'fe1320a6-706a-4c54-8847-5fa265ddb8cf', 'c46dac89-7bbb-4bed-9d92-22a756467ec1')
   and e.main_page_status::text in ('requested', 'denied')
   and e.removed_at is null;
-- Expected: 5 rows the first time, 0 rows on a second run.
-- Check: select count(*) from public.events where legacy_id in (<the 5 ids above>) and status = 'removed';  -> 5
