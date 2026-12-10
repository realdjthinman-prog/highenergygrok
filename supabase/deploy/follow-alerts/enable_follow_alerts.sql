-- Switch follow alerts ON (run after the frontend PR is merged and deployed). In-app alerts start at the next 5-minute tick;
-- email / push go out only once RESEND_API_KEY / VAPID_PRIVATE_KEY are set as Supabase function secrets.
update he_private.alert_config set enabled = true, enabled_at = coalesce(enabled_at, now()), updated_at = now(),
  send_url = coalesce(send_url, 'https://amcigukirevotwxzjlxq.supabase.co/functions/v1/follow-alerts')
 where id;
select enabled, enabled_at, send_url from he_private.alert_config;
-- OFF again (nothing is lost; queued changes keep being snapshotted, nobody is notified):
--   update he_private.alert_config set enabled = false, updated_at = now() where id;
