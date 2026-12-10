-- Undo 20261231100000_follow_alerts.sql. Idempotent. Removes ONLY what that migration added: the cron job, both triggers,
-- the functions, he_private.alert_* tables, public.notification_settings and public.push_subscriptions.
-- Kept: user_follows, notifications (follow_alert rows stay readable; delete them yourself if wanted:
--   delete from public.notifications where kind = 'follow_alert';), and the pg_cron / pg_net extensions
--   (other jobs may use them; drop by hand if nothing else does).
do $$ begin
  if to_regclass('cron.job') is not null then
    execute 'select cron.unschedule(jobid) from cron.job where jobname = $1' using 'he-follow-alerts';
  end if;
end $$;
drop trigger if exists he_events_z_follow_alerts on public.events;
drop trigger if exists he_event_people_z_follow_alerts on public.event_people;
drop function if exists public.alerts_report(jsonb);
drop function if exists public.alerts_claim(integer);
drop function if exists public.alerts_unsubscribe(uuid);
drop function if exists public.delete_push_subscription(text);
drop function if exists public.save_push_subscription(text, text, text, text);
drop function if exists public.set_notification_settings(boolean, boolean);
drop function if exists public.get_notification_settings();
drop function if exists he_private.alerts_dry_run(integer);
drop function if exists he_private.alerts_tick(integer);
drop function if exists he_private.alert_process_event(uuid, boolean);
drop function if exists he_private.alert_recipients(uuid, text[]);
drop function if exists he_private.alert_event_people_trg();
drop function if exists he_private.alert_events_trg();
drop function if exists he_private.alert_enqueue(uuid, text, date);
drop function if exists he_private.alert_message(boolean, text, date, text, text[], text[], text[]);
drop function if exists he_private.alert_names(text[]);
drop function if exists he_private.alert_event_targets(uuid);
drop function if exists he_private.alert_event_live(public.events);
drop function if exists he_private.alert_event_day(public.events);
drop function if exists he_private.alert_tidy(text);
drop function if exists he_private.alert_parse_names(text);
drop function if exists he_private.alert_is_placeholder(text);
drop function if exists he_private.alert_key(text);
drop table if exists public.push_subscriptions;
drop table if exists public.notification_settings;
drop table if exists he_private.alert_deliveries;
drop table if exists he_private.alert_event_state;
drop table if exists he_private.alert_outbox;
drop table if exists he_private.alert_config;
