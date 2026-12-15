-- E-mail reminders + marketing: read-only check. Before applying it answers CHECK|f|...; after it must say ok|t|t|t|t|t|t|t|t|0
-- (the last column = how many people have opted in to marketing e-mail so far).
select case when c.tables = 4 and c.fns = 23 and c.anon = 0 and c.rls and c.cfg and c.off then 'ok' else 'CHECK' end as result,
       c.tables = 4 as tables_ok, c.fns = 23 as functions_ok, c.anon = 0 as no_public_grants, c.rls as rls_on, c.cfg as config_row, c.off as reminders_off_by_default,
       c.has_events_cols as event_columns_ok, c.has_users_meta as auth_metadata_ok, c.opted_in
  from (select
    (select count(*) from pg_class where relnamespace = 'he_private'::regnamespace and relname in ('email_config', 'email_consent', 'email_campaigns', 'email_sends'))::int as tables,
    (select count(*) from pg_proc where (pronamespace = 'public'::regnamespace and proname like 'email\_%') or (pronamespace = 'he_private'::regnamespace and proname like 'email\_%'))::int as fns,
    (select count(*) from pg_proc where pronamespace in ('public'::regnamespace, 'he_private'::regnamespace) and proname like 'email\_%'
        and (has_function_privilege('anon', oid, 'execute') or has_function_privilege('authenticated', oid, 'execute')))::int as anon,
    coalesce((select bool_and(relrowsecurity) from pg_class where relnamespace = 'he_private'::regnamespace and relname in ('email_config', 'email_consent', 'email_campaigns', 'email_sends')), false) as rls,
    case when to_regclass('he_private.email_config') is not null then (xpath('/row/n/text()', query_to_xml('select count(*) as n from he_private.email_config', false, true, '')))[1]::text::int = 1 else false end as cfg,
    case when to_regclass('he_private.email_config') is not null then (xpath('/row/n/text()', query_to_xml('select count(*) as n from he_private.email_config where reminders_enabled', false, true, '')))[1]::text::int = 0 else true end as off,
    (select count(*) = 4 from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name in ('starts_at', 'recurring_group_id', 'moderation_status', 'memorial_group_id')) as has_events_cols,
    (select count(*) = 1 from information_schema.columns where table_schema = 'auth' and table_name = 'users' and column_name = 'raw_user_meta_data') as has_users_meta,
    case when to_regclass('he_private.email_consent') is not null then (xpath('/row/n/text()', query_to_xml('select count(*) as n from he_private.email_consent where marketing_opt_in', false, true, '')))[1]::text::int else 0 end as opted_in) c;
