-- Read only. Expect: table_exists=t, rls_on=t, anon_can_select=f, authenticated_has_policy_only_for_admin=t, rows = number described so far.
select to_regclass('public.flyer_styles') is not null                                   as table_exists,
       (select relrowsecurity from pg_class where oid = 'public.flyer_styles'::regclass) as rls_on,
       has_table_privilege('anon', 'public.flyer_styles', 'select')                       as anon_can_select,
       (select count(*) = 1 and bool_and(qual ilike '%he_is_admin%') from pg_policies
         where schemaname = 'public' and tablename = 'flyer_styles')                     as authenticated_has_policy_only_for_admin,
       (select count(*) from public.flyer_styles)                                         as rows;
