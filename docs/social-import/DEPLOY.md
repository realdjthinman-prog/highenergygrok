# Import events from Instagram / Facebook: deploy runbook

Nothing here runs by itself. The feature stays **dark** until `META_IMPORT_ENABLED=true`. Even while it's dark, the Meta
data-deletion and deauthorize callbacks work, so Meta's checks pass.

## Which Meta API path, and why

Meta offers three ways to read a business's Instagram ([overview](https://developers.facebook.com/docs/instagram-platform/overview),
[Unified Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login)):

| path | host | needs a Facebook Page? | token | webhooks for new posts |
|---|---|---|---|---|
| **Instagram API with Facebook Login for Business** + Pages API (**chosen**) | graph.facebook.com | yes, the IG pro account must be linked to a Page | long-lived user token → **Page tokens that don't expire** ([long-lived tokens](https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived)) | Page `feed`: yes. Instagram: no media field ([fields](https://developers.facebook.com/docs/instagram-platform/webhooks)) |
| Instagram API with Instagram Login (optional add-on, off unless `META_IG_APP_*` is set) | graph.instagram.com | no | 60 days, refreshable after 24 h ([business login](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/business-login), [refresh](https://developers.facebook.com/documentation/instagram-platform/reference/refresh_access_token)) | Instagram: no media field |
| Unified Login (new) | graph.facebook.com | no | business-integration system user token | same; also needs the user to have a business portfolio ([eligibility](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/eligibility-and-troubleshooting)) |

Why Facebook Login for Business:
- **One connect covers both.** A single dialog connects the user's Facebook Pages *and* the Instagram pro accounts linked to
  them.
- **Facebook Pages are covered.** The Instagram-only paths can't read Facebook Pages.
- **Tokens don't expire.** No refresh cron is needed. The only limit is Meta's 90-day data-access window, which the user
  renews by using the app (we track `data_access_expires_at` and show "Reconnect").
- **Webhooks.** The Page `feed` webhook gives near-real-time Facebook imports.
- **It fits what we already have.** Same host, the same `api/_lib/meta.js` error handling, and the same Meta app as admin
  posting (`META_APP_ID` / `META_APP_SECRET`). It's also what the original app used (`server/routes/shop.ts` `/api/facebook/connect`).

Caveat: Instagram has **no webhook for new posts**, on any path ([webhook fields](https://developers.facebook.com/docs/instagram-platform/webhooks):
comments, mentions, messages, story insights, ...). So Instagram accounts are polled:
- on connect,
- on **Sync now**,
- by the daily cron (Vercel Hobby crons run at most once a day: [limits](https://vercel.com/docs/cron-jobs/usage-and-pricing)),
- and, optionally, by Supabase pg_cron every 30 min (below).

The `mentions` webhook (someone tags the account) is accepted and just queues a sync.

Instagram Login is wired in as an option for accounts that have no Page. Meta's App Review page says an app uses *either*
Facebook Login or Instagram Login for the Instagram API, not both. If you want both, create a **second Meta app** for Instagram
Login and put its id and secret in `META_IG_APP_ID` / `META_IG_APP_SECRET` ([app review](https://developers.facebook.com/documentation/instagram-platform/app-review)).

## What it reads

**Instagram** ([IG media](https://developers.facebook.com/docs/instagram-platform/reference/instagram-media),
[IG user media](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media)):
- `GET /{ig-user-id}/media` and `GET /{ig-user-id}/stories` (stories live 24 h).
- Fields: `id, caption, media_type, media_product_type, media_url, thumbnail_url, permalink, timestamp,
  children{id,media_type,media_url,thumbnail_url}`.
- Videos and reels use `thumbnail_url` (`media_url` is omitted for copyrighted audio).

**Facebook** ([Page posts](https://developers.facebook.com/documentation/pages-api/posts)):
- `GET /{page-id}/posts` with fields
  `id, message, created_time, permalink_url, full_picture, status_type, attachments{media_type,type,url,media{image{src,width,height}},subattachments{...}}`.

**Each sync:**
1. Takes posts from the last `META_IMPORT_LOOKBACK_DAYS` (14). On the first sync it's capped at 15 new items per connection
   per run, and the rest come next run.
2. Skips media we already have (unique `(platform, media_id)`) and our own admin auto-posts (`social_posts.external_id`).
3. Copies the images into our storage (R2 when `MEDIA_STORAGE=r2`, otherwise the Supabase `flyers` bucket) under
   `u/<owner>/social-...jpg`. Instagram CDN links expire, and the copy is ready to publish as `flyer_url` with no re-upload.
4. Classifies each item:
   - a caption heuristic (dates, times, doors, tickets, 21+, ...);
   - plus, when `XAI_API_KEY` is set, a tiny Grok vision yes/no call (`detail: low`, 120 tokens).
5. Keeps every item, so the user can open "other posts". Only flyers are shown by default.

Making the event uses the **existing** `analyse-flyer` function on our copy, with the user's JWT, so the same role gate and
rate limits apply. The caption is never fed into event fields.

## 1. SQL (paste into the SQL editor, in order)

**Prerequisites** (already on live if those features shipped):
- roles-badges `20261217000000_role_gated_create.sql`: provides `he_can_create`, `he_is_admin` and `he_session_is_admin`.
- admin-social (`social_sets`, `social_posts`). The migration checks for both and stops with a clear message if either is missing.

**Steps:**
1. `supabase/migrations/20261219000000_social_flyer_import.sql` (safe to re-run).
2. `supabase/deploy/social-import/check_social_flyer_import.sql` should print one row: `ok | t | t | t | t`.
3. Undo, if ever needed: `supabase/deploy/social-import/social_flyer_import_undo.sql`. It drops the import tables and functions,
   but leaves `events.instagram_post_url` / `facebook_post_url`, which existed before this feature.

**What the migration creates:**
- `public.social_connections`, `public.social_import_items` and `public.social_import_deletions`, all with RLS. Owners see their
  own rows, admins see all, and there are no client writes. Changes go through RPCs.
- `he_private.social_tokens`, which holds the AES-GCM ciphertext only:
  - no `anon` / `authenticated` grants, and the schema isn't exposed to PostgREST;
  - the encryption key lives only in Vercel, so even a database dump has no usable tokens.
- Client RPCs (listed in CONTRACT.md) and `service_role`-only RPCs for the server.

## 2. Vercel env vars (Production, plus Preview if you test there)

| var | value |
|---|---|
| `META_IMPORT_ENABLED` | `true` to turn it on (unset = dark) |
| `META_IMPORT_DRY_RUN` | `true` = fake Meta: the whole flow works with fake accounts and posts and no Meta calls. Use it on Preview first |
| `META_IMPORT_APP_ID`, `META_IMPORT_APP_SECRET` | the import app's App ID and App Secret (App settings → Basic). If unset, falls back to `META_APP_ID` / `META_APP_SECRET`, the admin-posting app. **Don't overwrite `META_APP_*`:** admin posting's system-user token belongs to that app |
| `META_IMPORT_CONFIG_ID` | Facebook Login for Business configuration id (step 3). Optional: without it, classic scopes are requested |
| `META_IMPORT_STATE_SECRET` | random, ≥ 32 chars: `openssl rand -hex 32` |
| `META_IMPORT_TOKEN_KEY` | 32 bytes, base64 or hex: `openssl rand -base64 32`. **Don't rotate it casually:** existing tokens become unreadable and users must reconnect |
| `META_IMPORT_VERIFY_TOKEN` | random string, also typed into the Meta webhook setup |
| `SUPABASE_SERVICE_ROLE_KEY` | already set (admin tools) |
| `CRON_SECRET` | already set (Vercel sends it to crons) |
| `XAI_API_KEY` | optional: turns on the vision classifier (otherwise heuristic only). `META_IMPORT_CLASSIFIER=heuristic\|vision\|auto` overrides; model `META_IMPORT_CLASSIFY_MODEL` (default `GROK_MODEL` or `grok-4.3`) |
| `META_IG_APP_ID`, `META_IG_APP_SECRET` | optional: Instagram Login (second app) |
| `META_IMPORT_LOOKBACK_DAYS` | optional, default 14 (1–90) |
| `META_IMPORT_RETURN_PATH` | optional, default `/import` (the UI route that reads `?connected=` / `?error=`) |
| `PUBLIC_SITE_ORIGIN`, `META_IMPORT_REDIRECT_URI` | optional; defaults `https://highenergy.app` and `<origin>/api/social-import/callback` |

`vercel.json` adds:
- the function `api/social-import/[action].js` (60 s, 1 GB). That makes **7** functions, under the Hobby limit of 12. Test
  files live in `api/_lib` so they aren't counted.
- the daily cron `/api/social-import/tick` at 13:30 UTC (8:30 am America/Detroit in winter).

## 3. Meta app dashboard (developers.facebook.com → the High Energy app)

1. **Use cases / products:** add **Facebook Login for Business**.
   - Under *Configurations*, create one:
     - access token type **User access token**;
     - assets **Pages** and **Instagram accounts**;
     - permissions `pages_show_list`, `pages_read_engagement`, `pages_manage_metadata`, `instagram_basic`, `business_management`.
   - Copy its id into `META_IMPORT_CONFIG_ID`.
   - Under *Settings*, set:
     - **Valid OAuth Redirect URIs** = `https://highenergy.app/api/social-import/callback`;
     - Client OAuth login and Web OAuth login ON;
     - Enforce HTTPS ON;
     - Strict mode ON.
2. **Webhooks**, *Page* object:
   - Callback URL `https://highenergy.app/api/social-import/webhook`.
   - Verify token = `META_IMPORT_VERIFY_TOKEN`. Meta calls `GET` with `hub.challenge`, and we echo it back.
   - Subscribe the field **feed**.
   - Optional: the *Instagram* object, field `mentions`.
   - We subscribe each Page automatically on connect (`POST /{page-id}/subscribed_apps?subscribed_fields=feed`)
     ([Pages webhooks](https://developers.facebook.com/documentation/pages-api/webhooks-for-pages),
     [getting started](https://developers.facebook.com/docs/graph-api/webhooks/getting-started)).
3. **App settings → Basic:**
   - **Data deletion callback URL** = `https://highenergy.app/api/social-import/data-deletion`.
   - **Deauthorize callback URL** (Facebook Login settings) = `https://highenergy.app/api/social-import/deauthorize`.
   - Privacy policy URL, terms URL, app icon (1024×1024) and category.
4. **App Review + Business Verification:** see META_APP_REVIEW.md. Until Advanced Access is granted, only people with a role on
   the app (admins, developers, testers) can connect. That's enough for you to test with your own Page and Instagram.
5. Switch the app to **Live** after review (it should already be Live for admin posting).

## 4. Roll-out order

1. SQL (step 1) and the check.
2. Merge, after your OK. Deploy with `META_IMPORT_ENABLED` unset: nothing changes for users. The deletion callback can be
   registered in Meta now.
3. On Preview (or Production with only your account), set `META_IMPORT_ENABLED=true` and `META_IMPORT_DRY_RUN=true`.
   - Connect: you get fake "Dry Run Page" and "dryrun_ig" accounts with 2 posts each.
   - Try Make event, Dismiss and Disconnect.
4. Turn off `META_IMPORT_DRY_RUN` and connect your real Page and Instagram as an app admin (Standard Access works for role holders).
5. Record the screencasts, submit App Review, finish Business Verification.
6. After approval, announce the feature to promoters and venues.

## 5. Optional: sync Instagram more often than once a day

Vercel Hobby crons run at most daily. Either upgrade to Pro and change the schedule to `*/30 * * * *`, or call the tick from
Supabase (pg_cron + pg_net, SQL editor). The secret stays in Vault, not in the SQL text you share:

```sql
-- once: store CRON_SECRET in Vault (Dashboard → Vault, name 'he_cron_secret'), enable pg_cron + pg_net extensions, then:
select cron.schedule('he-social-import-tick', '*/30 * * * *', $$
  select net.http_get(
    url := 'https://highenergy.app/api/social-import/tick',
    headers := jsonb_build_object('Authorization', 'Bearer ' ||
      (select decrypted_secret from vault.decrypted_secrets where name = 'he_cron_secret')));
$$);
-- remove: select cron.unschedule('he-social-import-tick');
```

Each tick syncs up to 10 due connections within a ~50 s budget:
- queued connections first (webhook / Sync now);
- then the ones never synced or with the oldest sync, skipping anything synced in the last 25 min.

With only the daily Vercel cron and more than ~10 connected accounts, some accounts wait more than a day. That's the main
reason to add pg_cron.

Facebook Page webhooks don't wait for the tick: the webhook request itself syncs up to 3 queued connections right away (in
`waitUntil`).

## 6. Monitoring

Logs are JSON lines tagged `{"social_import": true, ...}`:
- `sync_now`
- `drafted`
- `meta_deletion`
- `sync_failed`
- `classify_http` / `classify_error`
- `callback_failed`
- `{action, error}` for unexpected errors

The tick returns its own JSON summary (synced / new / results).

Tokens are never logged (`redact()` from meta.js). Admins can query `social_connections` (status, last_sync_error) in the
SQL editor.
