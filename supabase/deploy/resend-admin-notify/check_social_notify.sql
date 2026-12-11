-- Read-only. Every `ok` should be true after social_notify.sql (the migration 20261231210000_social_notify.sql).
select * from (values
  ('tables: RLS on, no anon / authenticated privileges',
     (select count(*) = 2 and bool_and(c.relrowsecurity and not has_table_privilege('anon', c.oid, 'select') and not has_table_privilege('authenticated', c.oid, 'select'))
        from pg_class c where c.relnamespace = 'he_private'::regnamespace and c.relname in ('social_notify_config', 'social_notify_outbox'))),
  ('config row exists (enabled stays false until enable_social_notify.sql)',
     (select count(*) = 1 from he_private.social_notify_config)),
  ('trigger on social_sets',
     exists (select 1 from pg_trigger t where t.tgrelid = 'public.social_sets'::regclass and t.tgname = 'social_notify_after_write' and not t.tgisinternal)),
  ('service RPCs: service_role only',
     has_function_privilege('service_role', 'public.social_notify_claim(integer)', 'execute')
     and has_function_privilege('service_role', 'public.social_notify_finish(bigint,boolean,text)', 'execute')
     and not has_function_privilege('anon', 'public.social_notify_claim(integer)', 'execute')
     and not has_function_privilege('authenticated', 'public.social_notify_claim(integer)', 'execute')
     and not has_function_privilege('authenticated', 'public.social_notify_finish(bigint,boolean,text)', 'execute')),
  ('trigger function is not callable by clients',
     not has_function_privilege('anon', 'he_private.social_notify_trg()', 'execute') and not has_function_privilege('authenticated', 'he_private.social_notify_trg()', 'execute'))
) as t(check_name, ok);
