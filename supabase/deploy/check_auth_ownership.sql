-- Read only. Paste in the SQL editor after 20261209000000_auth_ownership.sql. Expect one row: result = ok.
select case when not has_function_privilege('anon', 'public.publish_event(jsonb,jsonb,jsonb,jsonb)', 'execute')
             and has_function_privilege('authenticated', 'public.submit_flyer(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)', 'execute')
             and not has_function_privilege('anon', 'public.submit_flyer(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)', 'execute')
             and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name = 'owner_id')
             and (to_regclass('public.event_media') is null or not has_table_privilege('anon', 'public.event_media', 'select'))
             and (to_regprocedure('public.link_event_series(uuid,text)') is null or not has_function_privilege('anon', 'public.link_event_series(uuid,text)', 'execute'))
            then 'ok' else 'NOT OK: re-run 20261209000000_auth_ownership.sql' end as result,
       has_function_privilege('anon', 'public.publish_event(jsonb,jsonb,jsonb,jsonb)', 'execute') as anon_can_publish_event,
       has_function_privilege('authenticated', 'public.submit_flyer(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)', 'execute') as signed_in_can_submit,
       has_table_privilege('anon', 'public.events', 'insert') as anon_can_insert_events,
       (select count(*) from public.app_admins) as admins,
       (select count(*) from public.events where owner_id is not null) as owned_events,
       (select string_agg(policyname, ', ') from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'he_flyers_%') as storage_policies,
       case when to_regprocedure('public.link_event_series(uuid,text)') is null then 'series not installed'
            when has_function_privilege('anon', 'public.link_event_series(uuid,text)', 'execute') then 'NOT OK: anon can link series, re-run'
            else 'ok' end as series_grants;
