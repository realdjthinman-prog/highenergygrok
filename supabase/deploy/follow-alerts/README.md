# Follow alerts (lineup / new-event alerts)

When an event becomes publicly visible, or a visible upcoming event gets a new DJ, promoter or venue, the users who follow
any of them get ONE alert for that event: in the app (always), by email (default on) and as a phone push (opt-in).

| Piece | Where |
| --- | --- |
| SQL (tables, triggers, RPCs, 5-minute pg_cron job) | `supabase/migrations/20261231100000_follow_alerts.sql` (= `follow_alerts.sql` here) |
| Sender (Resend email + Web Push, one-click unsubscribe) | `supabase/functions/follow-alerts` (+ `_shared/webPush.ts`), deployed with verify_jwt = false |
| Settings UI | Profile → Notifications (`src/components/NotificationSettings.jsx`), `/unsubscribe` page |
| Push display | `public/push-sw.js`, imported by the PWA service worker (`vite.config.js` → `workbox.importScripts`) |

## State on prod (2026-12-10)
- SQL applied (connector migration `follow_alerts`). **Switched off** (`he_private.alert_config.enabled = false`): the triggers
  queue changes and the tick keeps lineup snapshots current, but nobody is notified and nothing is sent.
- Edge function `follow-alerts` deployed. Without `RESEND_API_KEY` / `VAPID_PRIVATE_KEY` it marks email / push "skipped".

## Switching on (after the frontend PR is merged and deployed)
1. Supabase → Edge Functions → Secrets:
   - `RESEND_API_KEY` = a Resend API key (Sending access, domain highenergy.app). Optional `ALERTS_FROM`
     (default `High Energy Events <alerts@highenergy.app>`), `ALERTS_REPLY_TO`.
   - `VAPID_PRIVATE_KEY` = the private half of the VAPID pair whose public half is in `src/lib/pushSupport.js`.
     Optional `VAPID_SUBJECT` (default `mailto:alerts@highenergy.app`).
2. Resend → Domains: `highenergy.app` verified (DKIM `resend._domainkey`, SPF/MX on `send.highenergy.app`; see docs/r2-media/DEPLOY.md).
3. Run `enable_follow_alerts.sql` in the SQL editor.

## Checks
- `check_follow_alerts.sql` → `ok|t|t|t|t|t`
- `dry_run.sql` → per upcoming event: names, recipients, would-email, would-push (counts only, writes nothing)
- Manual tick: `select he_private.alerts_tick();`  Queue: `select * from he_private.alert_outbox order by id desc limit 20;`
- Local tests: `PGHOST=… PGPORT=… PGUSER=postgres supabase/tests/run_follow_alerts.sh`; `deno test supabase/functions/_shared/webPush_test.ts supabase/functions/follow-alerts/handler_test.ts`

## Off / undo
- Pause: `update he_private.alert_config set enabled = false where id;`
- Full undo: `follow_alerts_undo.sql` (drops only what the migration added; keeps user_follows, notifications, pg_cron, pg_net).
- Edge function: delete `follow-alerts` in Supabase → Edge Functions.
