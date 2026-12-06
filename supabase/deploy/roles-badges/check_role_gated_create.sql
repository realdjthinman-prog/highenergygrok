-- Read-only check after pasting 20261217000000_role_gated_create.sql and 20261218000000_user_follows.sql.
-- Expect: ok | t | t | t | t
--   tables present | creation gate trigger on events | flyers upload policy uses he_can_create | no client writes to user_roles |
--   user_follows present with RLS
select case when to_regclass('public.user_roles') is not null and to_regclass('public.role_requests') is not null
             and to_regclass('public.user_badges') is not null then 'ok' else 'MISSING TABLES' end,
       exists (select 1 from pg_trigger where tgname = 'he_events_require_creator' and tgrelid = 'public.events'::regclass and not tgisinternal),
       (to_regclass('storage.objects') is null)
         or exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'he_flyers_insert'
                     and with_check like '%he_can_create%'),
       not has_table_privilege('authenticated', 'public.user_roles', 'insert') and not has_table_privilege('authenticated', 'public.role_requests', 'insert'),
       to_regclass('public.user_follows') is not null
         and (select relrowsecurity from pg_class where oid = to_regclass('public.user_follows')) is true;
