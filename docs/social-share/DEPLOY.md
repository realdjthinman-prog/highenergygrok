# Share out: deploy runbook

Contract: [CONTRACT.md](CONTRACT.md). Nothing here runs by itself. Share stays **dark** until `META_SHARE_ENABLED=true`. Import is
unaffected either way.

## 1. Database (Supabase SQL editor; after the import migration)

1. Paste `supabase/migrations/20261220000000_social_share_out.sql`. It is safe to run twice.
2. Paste `supabase/deploy/social-share/check_social_share_out.sql`. Expect **`ok|t|t|t|t`**.
3. Undo, if ever needed: `supabase/deploy/social-share/social_share_out_undo.sql`.
   - It drops the share log and RPCs.
   - Connections, tokens and import data stay.
   - Posts already on Meta stay there.

## 2. Vercel env (Production, then redeploy)

| var | value | notes |
|---|---|---|
| `META_SHARE_ENABLED` | `true` | Turns on `share-preview` / `share`, and makes connect ask for the publish permissions. Leave it **off** until the Meta app has the permissions (step 3); otherwise users see them in the dialog before they are approved. With the app in Development mode, people with a role on the app (admins, developers, testers) can test right away. |
| `META_SHARE_DRY_RUN` | `true` for a first click-through, then remove | Every check plus the share log, but no uploads and no Graph calls |
| `META_SHARE_MAX_PER_DAY` | optional, default `25` | Posts per user per 24 h, one per account. 1-500 |
| `META_GRAPH_VERSION` | optional, default `v24.0` | Shared with import and admin posting |

Already set for import, and reused:
- `META_IMPORT_APP_ID` / `META_IMPORT_APP_SECRET` (falling back to `META_APP_*`);
- `META_IMPORT_STATE_SECRET`, `META_IMPORT_TOKEN_KEY`, `SUPABASE_SERVICE_ROLE_KEY`;
- the `R2_*` vars and `MEDIA_STORAGE`. Rendered images go to R2 when `MEDIA_STORAGE=r2`, else to the Supabase `flyers` bucket
  under `social/share/`.

No new function. `vercel.json` is unchanged: 6 functions; the share actions live in `api/social-import/[action].js`
(`maxDuration` 60).

## 3. Meta dashboard (the classic Facebook Login app made for import)

1. **Use cases / Permissions.** Add **`pages_manage_posts`** and **`instagram_content_publish`**.
   - Classic app: App Review → Permissions and Features, request both (Standard Access works for app-role users right away).
   - If you later switch to Facebook Login for Business with a configuration (`META_IMPORT_CONFIG_ID`), add both to the
     configuration; with `config_id` the code doesn't send `scope`.
2. **Instagram.** The IG account must be a professional account (Business or Creator) linked to a Facebook Page the user
   manages, with a role on the Page that can create content. Same requirement as import.
3. **App Review.** Submit the two publish permissions **as their own submission**, after or alongside import's. Text and
   screencast: `docs/social-import/META_APP_REVIEW.md` → *Share out permissions*. Advanced Access also needs Business
   Verification (already in review).
4. **Data deletion callback.** After this branch is deployed, try setting
   `https://highenergy.app/api/social-import/data-deletion` again under App settings → Basic → Data deletion → Data deletion
   callback URL.
   - Before, the endpoint answered **405** to `GET`, and Meta's URL check most likely reads that as "not valid".
   - It now answers 200 to `GET` / `HEAD`; the signed `POST` is unchanged.
   - If Meta still refuses, keep the instructions URL you already set (e.g. `https://highenergy.app/privacy#meta`), which Meta accepts as an
     alternative.
   - Check that `highenergy.app` is in App domains and the Website platform URL is `https://highenergy.app/`.
5. **Privacy policy.** `public/privacy.html` on this branch adds the publish permissions and a *Sharing to your connected
   accounts* section (`#meta-share`). `public/terms.html` has the matching lines. Merge before submitting App Review.

## 4. After switching on: everyone reconnects once

Every connection made before `META_SHARE_ENABLED` was on lacks the publish permission:
- `my_share_connections` shows `needs_reconnect`;
- `share` answers `needs_reconnect`;
- the fix is **Reconnect**: the same connect button, which sends `auth_type=rerequest`.

Import keeps working on those connections in the meantime.

## 5. Smoke test (your own account)

1. Turn on `META_SHARE_DRY_RUN=true` and `META_SHARE_ENABLED=true`, then redeploy.
2. Reconnect your Page (the dialog should now list the two publish permissions).
3. `rpc/my_share_connections` should show `can_publish: true`.
4. `POST /api/social-import/share-preview` with one of your events should return the default caption.
5. `POST /api/social-import/share` should return `dry_run: true` with `status: posted`. `rpc/my_shares` shows the row with
   `dry_run: true`.
6. Remove `META_SHARE_DRY_RUN` and redeploy.
7. Share one event to your own Page, then two events to your IG (a carousel). Check the permalinks.
