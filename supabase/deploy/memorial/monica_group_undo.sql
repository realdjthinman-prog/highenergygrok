-- Undo of monica_group.sql: the 3 posted events go back to the regular feed, the 2 program parts and the group are deleted.
-- Expected result: one row  monica_group_undone | 0 | 0 | 3
--   (no group, no linked events, the 3 posted events still exist)
update public.events set memorial_group_id = null where memorial_group_id = '6d0f3a52-9c1e-4b7a-8f25-3e9d1c7b4a10'
   and id in ('f48cfffc-3977-4faf-a038-0c2211f357c2', '0a6a544e-1736-4cad-b1a6-d5aafd91e871', 'f45e822d-8dd2-4d3b-abc6-619d0c3e394b');
delete from public.events where id in ('6d0f3a52-9c1e-4b7a-8f25-3e9d1c7b4a11', '6d0f3a52-9c1e-4b7a-8f25-3e9d1c7b4a12');
delete from public.memorial_groups where id = '6d0f3a52-9c1e-4b7a-8f25-3e9d1c7b4a10';
select 'monica_group_undone' as status,
       (select count(*) from public.memorial_groups where id = '6d0f3a52-9c1e-4b7a-8f25-3e9d1c7b4a10') as groups,
       (select count(*) from public.events where memorial_group_id = '6d0f3a52-9c1e-4b7a-8f25-3e9d1c7b4a10') as linked_events,
       (select count(*) from public.events where id in ('f48cfffc-3977-4faf-a038-0c2211f357c2', '0a6a544e-1736-4cad-b1a6-d5aafd91e871', 'f45e822d-8dd2-4d3b-abc6-619d0c3e394b')) as posted_events_kept;
