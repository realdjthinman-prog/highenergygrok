-- STEP 6 (read-only). One row; every column should read as shown under "Expected".
select
  (select count(*) from public.events where owner_id is null)                                         as unowned_events,      -- 0
  (select count(*) from public.events where legacy_id in ('05fb8468-9971-4b7a-9101-92e97f046105', 'a2ab16ff-a8b1-4269-b4d0-aebb0998d3f1',
     '13c44e38-58e0-460b-9b1e-6107f8988d82', 'fe1320a6-706a-4c54-8847-5fa265ddb8cf', 'c46dac89-7bbb-4bed-9d92-22a756467ec1')
     and removed_at is null)                                                                         as unapproved_left,     -- 0
  (select count(*) from public.admin_audit_log where action = 'claim_unowned')                        as audit_claims,        -- = the claim paste "assigned"
  (select count(*) from public.admin_audit_log where action = 'remove_event')                         as audit_removals,      -- >= 5
  (select count(*) from public.admin_audit_log where action = 'merge')                                as audit_merges,        -- = rows in he_private.event_merges
  (select count(*) from pg_trigger where tgname in ('he_events_default_owner', 'he_events_status_stamp', 'he_events_status_notify', 'he_audit_event_merges')) as triggers, -- 4
  (select count(*) from pg_proc where proname in ('admin_set_event_visibility', 'admin_list_events', 'admin_find_users', 'admin_set_event_owner',
     'list_event_lineup', 'lineup_add', 'lineup_update', 'lineup_reorder', 'lineup_remove', 'my_lineup_events')) as rpcs,       -- 10
  has_table_privilege('anon', 'public.admin_audit_log', 'select')                                     as anon_reads_audit;    -- false
