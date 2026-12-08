-- Read-only check after pasting 20261219000000_social_flyer_import.sql. Expect one row: ok|t|t|t|t
select concat_ws('|',
  case when to_regclass('public.social_connections') is not null and to_regclass('public.social_import_items') is not null
        and to_regclass('he_private.social_tokens') is not null and to_regprocedure('public.list_import_items(text,uuid,boolean,integer,timestamptz,boolean)') is not null
       then 'ok' else 'MISSING' end,
  -- clients cannot touch the token table at all
  not has_table_privilege('authenticated', 'he_private.social_tokens', 'select') and not has_table_privilege('anon', 'he_private.social_tokens', 'select'),
  -- no client writes on connections / items
  not has_table_privilege('authenticated', 'public.social_connections', 'insert') and not has_table_privilege('authenticated', 'public.social_import_items', 'update'),
  -- service RPCs are not callable by clients
  not has_function_privilege('authenticated', 'public.social_connection_token(uuid)', 'execute') and not has_function_privilege('anon', 'public.social_connection_token(uuid)', 'execute'),
  -- the source-link columns exist
  (select count(*) = 2 from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name in ('instagram_post_url', 'facebook_post_url'))
);
