# Admin e-mail alerts for scheduled social posts (Resend)

When an admin schedules a social post, the admin(s) get an e-mail: caption snippet, time (Detroit), platforms and accounts, who scheduled it,
the events in it, and a link to `/admin/social`. The Tuesday weekend-roundup draft ("approve it before it posts") sends one too.
The original site did the same thing (`server/scheduler.ts` -> `sendScheduledPostApprovalEmail`, through Resend).

| Piece | Where |
| --- | --- |
| Resend helper (REST `fetch`, never throws, no-op without a key) | `api/_lib/email.js` |
| Mail content + drain loop | `api/_lib/socialNotify.js` |
| Endpoint `GET/POST /api/social/notify` (+ daily tick backstop) | `api/social/[action].js` |
| SQL (queue, trigger on `social_sets`, 2 service RPCs) | `supabase/migrations/20261231210000_social_notify.sql` (= `social_notify.sql` here) |
| Tests | `api/_lib/email.test.mjs`, `api/_lib/socialNotify.test.mjs`, `api/_lib/socialAction.test.mjs`; SQL: `supabase/tests/run_social_notify.sh` |

## Why a database trigger
Scheduling is a browser -> Supabase RPC (`social_schedule`, `social_roundup_approve`); no Vercel function sees it, and the roundup draft is built inside the
database by the cron RPC. So the trigger queues the alert in the same transaction and pokes `/api/social/notify` with pg_net (same pattern as follow alerts).
The poke runs after commit, a notify error can never fail a schedule, and the endpoint takes no input (it only sends what was queued).

## Switching on (nothing is sent until all three are done)
1. Vercel -> Production env: `RESEND_API_KEY` (required). Optional: `RESEND_FROM` (default `High Energy Events <notify@highenergy.app>`),
   `ADMIN_NOTIFY_EMAILS` (comma list; default = the admin accounts' own e-mails), `RESEND_REPLY_TO`. Redeploy.
2. Resend: `highenergy.app` verified (see docs/r2-media/DEPLOY.md: DKIM `resend._domainkey`, SPF/MX on `send.highenergy.app`).
3. Apply `social_notify.sql`, run `check_social_notify.sql` (expect `ttttt`), then `enable_social_notify.sql`.

## Checks / ops
- `check_social_notify.sql` -> five `true`.
- Queue: `select * from he_private.social_notify_outbox order by id desc limit 20;` (`sent_at` null = waiting, `error` = last failure, `attempts` max 5).
- Pause: `update he_private.social_notify_config set enabled = false where id;`  Roundup mail only: `set notify_roundup = false`.
- Undo: `social_notify_undo.sql` (drops only what the migration added).
- Local SQL test: `PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/run_social_notify.sh`.
