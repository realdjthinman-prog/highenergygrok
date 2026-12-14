-- Read-only check after applying featured_events.sql. Changes nothing.
select to_regclass('public.featured_purchases') as purchases_table, to_regclass('public.featured_settings') as settings_table,
       (select price_per_day_cents from public.featured_settings where id) as price_per_day_cents,
       (select count(*) from public.featured_purchases) as purchases,
       (select count(*) from public.featured_active(false)) as featured_now,
       (select relrowsecurity from pg_class where oid = 'public.featured_purchases'::regclass) as rls_on,
       (select count(*) from cron.job where jobname = 'he-featured-expire') as expire_job;
