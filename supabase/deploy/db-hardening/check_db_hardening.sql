-- Read-only. Every `ok` should be true after 20261231220000_db_hardening.sql.
select * from (values
  ('anon / PUBLIC can no longer run the 5 closed functions',
     not exists (select 1 from pg_proc p where p.oid in (
       select to_regprocedure(s) from unnest(array['public.badges_for_users(uuid[])', 'public.he_hidden_ok(boolean,uuid)', 'public.he_series_after_insert()',
         'public.he_series_may_edit(uuid)', 'public.social_import_deletion_status(text)']) s where to_regprocedure(s) is not null)
       and has_function_privilege('anon', p.oid, 'execute'))),
  ('signed-in + server still run what they need (policy helper, series edit check, server-only deletion status)',
     coalesce(has_function_privilege('authenticated', to_regprocedure('public.he_hidden_ok(boolean,uuid)'), 'execute'), true)
     and coalesce(has_function_privilege('authenticated', to_regprocedure('public.he_series_may_edit(uuid)'), 'execute'), true)
     and coalesce(has_function_privilege('service_role', to_regprocedure('public.social_import_deletion_status(text)'), 'execute'), true)),
  ('the 9 public RPCs are still open to anon and have a fixed search_path',
     (select bool_and(has_function_privilege('anon', p.oid, 'execute') and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%'))
        from pg_proc p where p.pronamespace = 'public'::regnamespace
         and p.proname in ('alerts_unsubscribe', 'badges_for_user', 'event_primary_media', 'event_series_info', 'event_series_occurrences', 'list_event_media',
                           'public_roles_for_people', 'resolve_event_id', 'resolve_legacy_event_id'))),
  ('no function of ours in public / he_private / legacy has a mutable search_path',
     not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('public', 'he_private', 'legacy')
         and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
         and (p.proconfig is null or not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')))),
  ('no public policy calls auth.uid() / auth.jwt() / current_setting() un-wrapped',
     not exists (select 1 from pg_policies
       where schemaname = 'public'
         and regexp_replace(coalesce(qual, '') || ' ' || coalesce(with_check, ''), '\( SELECT auth\.(uid|jwt|role|email)\(\) AS \w+\)', '', 'g') ~ '(auth\.(uid|jwt|role|email)\(\)|current_setting\()')),
  ('duplicate events index gone, its twin stays',
     to_regclass('public.idx_events_date') is null and to_regclass('public.events_event_date_idx') is not null),
  ('foreign-key indexes exist',
     to_regclass('public.event_venue_venue_id_idx') is not null and to_regclass('public.event_venue_links_venue_id_idx') is not null
     and to_regclass('public.social_import_items_event_id_idx') is not null)
) as t(check_name, ok);
