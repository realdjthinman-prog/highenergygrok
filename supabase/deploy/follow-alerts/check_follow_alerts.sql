-- Follow alerts installed? Expect: ok|t|t|t|t|t
select 'ok',
  (select count(*) from pg_trigger where tgname in ('he_events_z_follow_alerts', 'he_event_people_z_follow_alerts')) = 2,
  to_regclass('he_private.alert_outbox') is not null and to_regclass('he_private.alert_deliveries') is not null,
  (select bool_and(relrowsecurity) from pg_class where oid in ('public.notification_settings'::regclass, 'public.push_subscriptions'::regclass)),
  not has_table_privilege('anon', 'public.notification_settings', 'select') and not has_table_privilege('anon', 'public.push_subscriptions', 'select'),
  not has_function_privilege('authenticated', 'public.alerts_claim(integer)', 'execute')
  and not has_function_privilege('anon', 'public.alerts_report(jsonb)', 'execute')
  and has_function_privilege('anon', 'public.alerts_unsubscribe(uuid)', 'execute');
