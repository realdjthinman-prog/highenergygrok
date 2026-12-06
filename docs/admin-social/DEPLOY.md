# Admin social posting — deploy

Branch `feat/admin-social-posting`. Backend only (the admin screens come from the UI bot). Order: database, env, deploy, check, dry run, go live.

## 1. Database (Supabase SQL editor)

Needs these earlier migrations already applied (check first, both must return a name, not null):

```sql
select to_regprocedure('public.he_require_admin()'), to_regclass('public.admin_audit_log');
```

If either is null, apply `20261209000000_auth_ownership.sql` and `20261213000000_admin_event_tools.sql` first.

Then paste the whole of `supabase/migrations/20261215000000_admin_social_posting.sql` and run it. It is safe to run twice. Check:

```sql
select count(*) from pg_proc where proname like 'social\_%';             -- 18
select has_function_privilege('authenticated', 'public.social_post_begin(uuid,text[],uuid)', 'execute');  -- false
select user_id from public.app_admins;                                    -- the admins who get the tool
```

No token, key or secret is stored in the database.

## 2. Vercel env (Project → Settings → Environment Variables, Production; server only, never `VITE_`)

| Name | Value |
|---|---|
| `META_APP_ID` | Meta app id (META_SETUP.md step 2) |
| `META_APP_SECRET` | Meta app secret |
| `META_PAGE_ID` | Facebook Page id |
| `META_IG_BUSINESS_ID` | Instagram professional account id linked to that Page |
| `META_SYSTEM_USER_TOKEN` | System-user token (never expires) with `pages_show_list, pages_read_engagement, pages_manage_posts, instagram_basic, instagram_content_publish` (META_SETUP.md) |
| `META_GRAPH_VERSION` | optional, default `v24.0` |
| `META_DRY_RUN` | `1` for the first deploy (step 5), then delete it |
| `CRON_SECRET` | long random string, e.g. `openssl rand -hex 32`. Vercel sends it to the cron as `Authorization: Bearer …`. Already set if `/api/storage-sweep` runs; the same value is reused. |
| `SUPABASE_SERVICE_ROLE_KEY` | already set (storage sweep, media upload) |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `R2_PUBLIC_BASE` | already set for media; slides go to `social/slides/…` in the same bucket. `R2_PUBLIC_BASE` must be public https (Meta downloads the slides from it). |
| `PUBLIC_SITE_ORIGIN` | `https://highenergygrok.vercel.app` (the live site origin; there is no custom domain in the repo yet). Used for the `/e/{id}` links in captions. Change this to the custom domain when one is attached. |

Redeploy after changing env vars.

## 3. Deploy

Merge/deploy as usual. `vercel.json` adds `api/social/[action].js` (60 s, 1024 MB) and the cron `0 14 * * *` (daily, 9 AM Detroit; Vercel Hobby only allows daily crons) → `/api/social/tick`. Function count goes up by one. Check Vercel → Settings → Cron Jobs lists `/api/social/tick`.

## 4. Check the Meta connection

Signed in as an admin in the app, from the browser console:

```js
const { data: { session } } = await supabase.auth.getSession()
await (await fetch('/api/social/meta-status', { headers: { Authorization: `Bearer ${session.access_token}` } })).json()
```

Expect `configured: true`, `token.valid: true`, `page.connected: true`, `instagram.connected: true`, `instagram.linked_to_page: true`, `r2.configured: true`. `missing` names any unset env var. `token.valid: false` → regenerate the system-user token (META_SETUP.md). A non-admin gets 403; no token 401. The response never contains the token.

Cron check (from a terminal; prints a JSON summary, posts nothing while `META_DRY_RUN=1`):

```sh
curl -s -H "Authorization: Bearer $CRON_SECRET" https://highenergygrok.vercel.app/api/social/tick
```

`401` means the secret is wrong. Expected: `{"roundup":"skipped"|"created"|"exists"|"empty","stuck":0,"claimed":0,…}`.

## 5. Dry run (`META_DRY_RUN=1`)

With dry run on, every Graph request is written to the function log (Vercel → Logs, lines with `dry_run_call`, `access_token` shown as `[redacted]`) and returned in the post response under `results[].calls`. Nothing is sent to Meta. Slides are still composed to R2 when R2 is set up (placeholder URLs otherwise). The post row is closed as `failed` with `dry_run: …` so the set can be posted for real later.

1. Create a set of 2–3 events (UI, or SQL as admin: `select social_create_set('Dry run', array['<event id>','<event id>']::uuid[])`).
2. `POST /api/social/post { "set_id": "…", "platforms": ["facebook","instagram"] }` with the admin token.
3. Confirm the calls: Facebook `PAGE/photos` ×N (`published:false`) then one `PAGE/feed` with `attached_media`; Instagram `content_publishing_limit`, `IG/media` ×N (`is_carousel_item`), status polls, `IG/media` CAROUSEL, poll, `IG/media_publish`. Open a slide URL to check the image.
4. Delete `META_DRY_RUN`, redeploy, post one real set, and check the permalink in `results[].permalink`.

## 6. Day to day

- Tuesday 09:00 Detroit (first tick after it): the weekend roundup draft is built for Thu–Sun and admins get an in-app notification. Catch-up ticks on Wednesday, or Thursday before the first Thursday event starts, will build it if Tuesday was missed; nothing is built Friday or later. It never posts until an admin approves it (`social_roundup_approve`).
- A failed post shows `error` on its row; fix the cause and post again (a new idempotency key is used; a platform that already posted is refused).
- A row left `posting` for 15 minutes becomes `failed` with `interrupted: …`. **Check the Page / Instagram before posting again**: Meta may have published it.
- Turn the feature off: remove the cron entry or unset `META_SYSTEM_USER_TOKEN` (posts then fail with `meta_not_configured`; nothing is sent).

## 7. Tests (local)

```sh
npm test                                   # caption, Graph client (mocked), slides, handler
PGHOST=/tmp PGPORT=54361 PGUSER=postgres supabase/tests/run_admin_social_posting.sh   # throwaway local Postgres only
(cd supabase/functions && deno test --allow-all)
npm run build
```
