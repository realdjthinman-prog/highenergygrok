-- Read-only. One row. Expected after event_edit.sql: status = ok, covers_set = 0 (until someone picks a cover).
select case
  when to_regprocedure('public.set_event_primary_media(uuid,uuid)') is null
    or to_regprocedure('public.event_primary_media(uuid[])') is null
    or to_regprocedure('public.edit_event(uuid,jsonb,jsonb)') is null
    or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name = 'primary_media_id')
  then 'MISSING: paste supabase/deploy/event-edit/event_edit.sql'
  when has_function_privilege('anon', 'public.edit_event(uuid,jsonb,jsonb)', 'execute')
    or has_function_privilege('anon', 'public.set_event_primary_media(uuid,uuid)', 'execute')
  then 'TOO OPEN: anonymous visitors can edit; re-paste event_edit.sql'
  when not has_function_privilege('authenticated', 'public.edit_event(uuid,jsonb,jsonb)', 'execute')
    or not has_function_privilege('anon', 'public.event_primary_media(uuid[])', 'execute')
  then 'BROKEN GRANTS: re-paste event_edit.sql'
  else 'ok' end as status,
  (select count(*) from public.events e where to_jsonb(e) ->> 'primary_media_id' is not null) as covers_set;
