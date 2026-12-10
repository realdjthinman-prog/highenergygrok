-- Switch the scheduled-post e-mail alerts ON. Run only after: the Vercel code with /api/social/notify is deployed, and
-- RESEND_API_KEY (+ ADMIN_NOTIFY_EMAILS or admin accounts with an e-mail) is set in Vercel Production.
update he_private.social_notify_config set enabled = true, updated_at = now() where id;
select enabled, notify_roundup, send_url from he_private.social_notify_config;
-- OFF again (nothing is lost; the trigger just queues nothing):
--   update he_private.social_notify_config set enabled = false, updated_at = now() where id;
-- Skip only the Tuesday roundup draft mail:
--   update he_private.social_notify_config set notify_roundup = false, updated_at = now() where id;
