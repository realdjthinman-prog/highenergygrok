-- Data fix 2026-12-09: remove the one wrong Mixology Sound link on "Bright Colors Day Rave After Hours Bashment" (2024-09-07).
-- The flyer bills New Production / Selector Buggy, Killa the Remix Don, High Energy Sound and Legend Sound; no Mixology.
-- The link came from a removed duplicate event (legacy 46a70137) at migration time. Deletes exactly one event_people row.
-- Backup: bright_colors_mixology_link_backup_before.json (same folder). Undo: bright_colors_mixology_link_undo.sql.
do $$
declare n int; b jsonb;
begin
  select to_jsonb(ep) into b from public.event_people ep
   where ep.id = 'fbf0c79e-e3fa-4c4a-940a-e71d002a93da'
     and ep.person_id = '9f63f22e-23c8-577c-ad43-d29e46470c54'
     and ep.event_id = '8707d393-3e6c-48ec-94a4-67aeb721d9d7';
  if b is null then raise exception 'link not found (already removed?)'; end if;
  if (select count(*) from public.event_people where person_id = '9f63f22e-23c8-577c-ad43-d29e46470c54'
        and event_id = '8707d393-3e6c-48ec-94a4-67aeb721d9d7') <> 1 then raise exception 'expected exactly one Mixology link on this event'; end if;

  delete from public.event_people where id = 'fbf0c79e-e3fa-4c4a-940a-e71d002a93da';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'expected to delete 1 row, deleted %', n; end if;

  insert into public.admin_audit_log (actor, actor_kind, action, event_id, before, after, reason)
  values (null, 'sql', 'remove_event_person_link', '8707d393-3e6c-48ec-94a4-67aeb721d9d7',
          jsonb_build_object('event_people', jsonb_build_array(b)), null,
          'Mixology Sound is not billed on this flyer (link came from a removed duplicate event); user approved');
end $$;
