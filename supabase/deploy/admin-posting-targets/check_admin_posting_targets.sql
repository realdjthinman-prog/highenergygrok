-- Read-only. Every `ok` should be true after 20261231200000_admin_posting_targets.sql.
select * from (values
  ('targets + deliveries: RLS on, no anon/authenticated privileges',
     (select bool_and(c.relrowsecurity and not has_table_privilege('anon', c.oid, 'select') and not has_table_privilege('authenticated', c.oid, 'select'))
        from pg_class c where c.relnamespace = 'he_private'::regnamespace and c.relname in ('social_post_targets', 'social_post_deliveries'))
     and (select count(*) = 2 from pg_class c where c.relnamespace = 'he_private'::regnamespace and c.relname in ('social_post_targets', 'social_post_deliveries'))),
  ('admin RPCs: signed-in only (each one also checks he_require_admin)',
     has_function_privilege('authenticated', 'public.social_post_target_list()', 'execute')
     and not has_function_privilege('anon', 'public.social_post_target_list()', 'execute')
     and not has_function_privilege('anon', 'public.social_post_target_set(uuid,boolean)', 'execute')),
  ('service RPCs: not callable by clients',
     not has_function_privilege('authenticated', 'public.social_post_targets_for(text)', 'execute')
     and not has_function_privilege('authenticated', 'public.social_post_delivery_begin(uuid,uuid,text,text)', 'execute')
     and not has_function_privilege('anon', 'public.social_post_delivery_finish(uuid,boolean,text,text,text)', 'execute')
     and has_function_privilege('service_role', 'public.social_post_targets_for(text)', 'execute')),
  ('missing scopes: read-only import connection needs pages_manage_posts',
     public.he_post_missing_scopes('facebook_page', 'facebook_login', array['pages_show_list', 'pages_read_engagement']) = array['pages_manage_posts']),
  ('missing scopes: full IG grant -> nothing missing',
     cardinality(public.he_post_missing_scopes('instagram', 'facebook_login', array['instagram_basic', 'instagram_content_publish', 'pages_read_engagement'])) = 0)
) as t(check_name, ok);
