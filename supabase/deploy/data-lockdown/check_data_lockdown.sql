-- Read-only. One row per check; every `ok` should be true after part 1 (and part 2 for the events lines).
select * from (values
  ('tickets / ticket_slots / flyer_uploads: RLS on, no anon/authenticated privileges',
     (select bool_and(c.relrowsecurity and not has_table_privilege('anon', c.oid, 'select') and not has_table_privilege('authenticated', c.oid, 'select'))
        from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname in ('tickets', 'ticket_slots', 'flyer_uploads'))),
  ('venues.phone / legacy_ids not readable by anon or authenticated',
     not has_column_privilege('anon', 'public.venues', 'phone', 'select') and not has_column_privilege('authenticated', 'public.venues', 'phone', 'select')
     and not has_column_privilege('anon', 'public.venues', 'legacy_ids', 'select')),
  ('venues.name still readable', has_column_privilege('anon', 'public.venues', 'name', 'select')),
  ('user_badges not readable by anon', not has_table_privilege('anon', 'public.user_badges', 'select')),
  ('event_media has no direct reads', not has_table_privilege('authenticated', 'public.event_media', 'select') and not has_column_privilege('anon', 'public.event_media', 'id', 'select')),
  ('internal views closed', not has_table_privilege('anon', 'public.events_feed', 'select') and not has_table_privilege('authenticated', 'public.series_overview', 'select')),
  ('match_event_series_fields signed-in only', not has_function_privilege('anon', 'public.match_event_series_fields(text,date,text,uuid,text,text,text[],uuid,integer)', 'execute')
     and has_function_privilege('authenticated', 'public.match_event_series_fields(text,date,text,uuid,text,text,text[],uuid,integer)', 'execute')),
  ('my_event_ids / my_events: signed-in only', not has_function_privilege('anon', 'public.my_events()', 'execute') and has_function_privilege('authenticated', 'public.my_event_ids()', 'execute')),
  ('flyers bucket: no anonymous listing', not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'he_flyers_read')),
  ('PART 2: events.owner_id / created_by / payee_stripe_account / legacy_* private',
     (select bool_and(not has_column_privilege(r, 'public.events', c, 'select'))
        from unnest(array['anon', 'authenticated']) r,
             unnest(array['owner_id', 'created_by', 'removed_by', 'moderated_by', 'payee_stripe_account', 'legacy_id', 'legacy_created_by', 'legacy_created_at', 'legacy_extra', 'parent_legacy_id']) c)),
  ('PART 2: events.title / event_date / flyer_url still public', has_column_privilege('anon', 'public.events', 'title', 'select') and has_column_privilege('anon', 'public.events', 'event_date', 'select') and has_column_privilege('anon', 'public.events', 'flyer_url', 'select'))
) as t(check_name, ok);
