-- Read-only check after people_media.sql: the column, table, RLS and functions exist.
select (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'people' and column_name = 'logo_url') as people_logo_url,
       (select relrowsecurity from pg_class where oid = 'public.person_managers'::regclass) as managers_rls,
       (select count(*) from pg_proc where proname in ('he_can_edit_person_media', 'admin_people_media', 'set_person_media', 'set_venue_logo')) as functions_4;
