-- Fewer e-mails (owner OK 2026-12-17: "cut 1,2 and 4" -> follow-alert e-mail off by default, 24-hour reminders off).
-- Safe to run more than once. Undo at the bottom (commented).
--   1. Follow-alert e-mail is opt-in (the Profile switch still turns it on); push and in-app alerts are unchanged.
--   2. The 24-hour reminder switch is off (it can be turned back on in /admin/email).
-- No data is deleted. he_private.alert_config.enabled stays as it is.
begin;

alter table public.notification_settings alter column email_alerts set default false;
update public.notification_settings set email_alerts = false, updated_at = now() where email_alerts is distinct from false;

-- the two functions that assumed "no row = e-mail on" now assume off
create or replace function public.get_notification_settings()
 returns jsonb language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $function$
declare uid uuid := auth.uid(); s public.notification_settings;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '28000', detail = 'not_signed_in'; end if;
  select * into s from public.notification_settings where user_id = uid;
  return jsonb_build_object('email_alerts', coalesce(s.email_alerts, false), 'push_alerts', coalesce(s.push_alerts, false),
    'push_devices', (select count(*) from public.push_subscriptions where user_id = uid),
    'email_ready', exists (select 1 from auth.users u where u.id = uid and u.email is not null and u.email_confirmed_at is not null));
end $function$;

create or replace function public.set_notification_settings(p_email_alerts boolean default null, p_push_alerts boolean default null)
 returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '28000', detail = 'not_signed_in'; end if;
  insert into public.notification_settings (user_id, email_alerts, push_alerts)
  values (uid, coalesce(p_email_alerts, false), coalesce(p_push_alerts, false))
  on conflict (user_id) do update set email_alerts = coalesce(p_email_alerts, notification_settings.email_alerts),
                                      push_alerts  = coalesce(p_push_alerts, notification_settings.push_alerts), updated_at = now();
  return public.get_notification_settings();
end $function$;

-- 24-hour reminders off (the daily run then claims and sends nothing)
update he_private.email_config set reminders_enabled = false, updated_at = now() where id and reminders_enabled;

commit;

-- self-check (read only): expect  false | 0 | false | true
select (select column_default from information_schema.columns where table_schema = 'public' and table_name = 'notification_settings' and column_name = 'email_alerts') as email_alerts_default,
       (select count(*) from public.notification_settings where email_alerts) as rows_email_on,
       (select reminders_enabled from he_private.email_config where id) as reminders_enabled,
       (select enabled from he_private.alert_config where id) as follow_alerts_enabled;

-- undo (only on the owner's say):
--   alter table public.notification_settings alter column email_alerts set default true;
--   update he_private.email_config set reminders_enabled = true where id;
--   (re-create get/set_notification_settings from supabase/migrations/20261231100000_follow_alerts.sql)
