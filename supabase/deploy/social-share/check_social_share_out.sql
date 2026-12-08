-- Read-only check after pasting 20261220000000_social_share_out.sql. Expect one row: ok|t|t|t|t
select concat_ws('|',
  case when to_regclass('public.social_shares') is not null and to_regprocedure('public.social_share_begin(uuid,jsonb)') is not null
        and to_regprocedure('public.social_share_finish(uuid,text,text,text,text,text)') is not null
        and to_regprocedure('public.my_shares(integer,timestamptz,boolean)') is not null and to_regprocedure('public.my_share_connections()') is not null
       then 'ok' else 'MISSING' end,
  -- clients read their own rows only (RLS on) and never write
  (select relrowsecurity from pg_class where oid = 'public.social_shares'::regclass)
    and not has_table_privilege('authenticated', 'public.social_shares', 'insert') and not has_table_privilege('authenticated', 'public.social_shares', 'update'),
  not has_table_privilege('anon', 'public.social_shares', 'select'),
  -- the service RPCs are closed to clients
  not has_function_privilege('authenticated', 'public.social_share_begin(uuid,jsonb)', 'execute')
    and not has_function_privilege('authenticated', 'public.social_share_finish(uuid,text,text,text,text,text)', 'execute'),
  -- scope rule: an import-only Page connection needs the publish permission
  public.he_share_missing_scopes('facebook_page', 'facebook_login', array['pages_show_list', 'pages_read_engagement']) = array['pages_manage_posts']
);
