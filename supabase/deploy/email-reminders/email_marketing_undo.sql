-- E-mail reminders + marketing: UNDO. Safe to re-run. DELETES every consent row, campaign and send log, and the config row (the mailing address):
-- export them first if you want them:
--   select * from he_private.email_consent; select * from he_private.email_campaigns; select * from he_private.email_sends; select * from he_private.email_config;
-- Nothing else is touched (reservations, tickets and events are not changed by the migration).
drop function if exists public.email_consent_set(uuid, text, boolean, text, boolean);
drop function if exists public.email_consent_mine(uuid, text[]);
drop function if exists public.email_unsubscribe(uuid);
drop function if exists public.email_suppress(text, text);
drop function if exists public.email_config_get();
drop function if exists public.email_config_set(uuid, boolean, integer, text);
drop function if exists public.email_audience_count(uuid, jsonb);
drop function if exists public.email_audience_options();
drop function if exists public.email_campaign_start(uuid, uuid, text, text, text, jsonb);
drop function if exists public.email_campaign_claim(uuid, integer);
drop function if exists public.email_send_finish(bigint, boolean, text, text, boolean);
drop function if exists public.email_provider_event(text, text);
drop function if exists public.email_log_test(uuid, uuid, text, boolean, text, text);
drop function if exists public.email_campaigns_list(integer);
drop function if exists public.email_campaign_detail(uuid);
drop function if exists public.email_reminder_claim(integer, timestamptz);
drop function if exists public.email_event_public(uuid);
drop function if exists public.email_reminder_stats();
drop function if exists he_private.email_audience_rows(uuid, jsonb);
drop function if exists he_private.email_campaign_close(uuid);
drop function if exists he_private.email_guest_events();
drop function if exists he_private.email_event_ok(public.events);
drop function if exists he_private.email_norm(text);
drop table if exists he_private.email_sends;
drop table if exists he_private.email_campaigns;
drop table if exists he_private.email_consent;
drop table if exists he_private.email_config;
