-- Undo for bright_colors_mixology_link_remove.sql: puts the one event_people row back exactly as it was
-- (values from bright_colors_mixology_link_backup_before.json). Not run.
insert into public.event_people (id, role, status, event_id, raw_name, person_id, created_at, billing_order, legacy_event_id, source_media_id, legacy_participant_id)
values ('fbf0c79e-e3fa-4c4a-940a-e71d002a93da', 'entertainer', 'confirmed', '8707d393-3e6c-48ec-94a4-67aeb721d9d7', null,
        '9f63f22e-23c8-577c-ad43-d29e46470c54', '2026-12-04T01:14:46.408147+00:00', null,
        '46a70137-11b4-4777-882b-333f8b02a3fb', null, '430cf45e-f05d-42bb-9583-5e8acb057466')
on conflict (id) do nothing;
insert into public.admin_audit_log (actor, actor_kind, action, event_id, before, after, reason)
values (null, 'sql', 'restore_event_person_link', '8707d393-3e6c-48ec-94a4-67aeb721d9d7', null,
        jsonb_build_object('event_people_id', 'fbf0c79e-e3fa-4c4a-940a-e71d002a93da'), 'undo of bright_colors_mixology_link_remove.sql');
