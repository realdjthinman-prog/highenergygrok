# Admin posting through the site's Facebook login

Admin posts (`/api/social/post`, the daily `/api/social/tick`) go to the Facebook Pages and Instagram accounts an admin
**connected on the site and turned on** at **Profile → Posting accounts** (`/admin/social`). No Page or Instagram id is
hard-coded in env any more.

## How it works

- **Connect.** `/admin/social` → *Connect Facebook for posting* calls `POST /api/social-import/connect {provider: 'facebook', purpose: 'posting'}`.
  - Admins only, and Facebook only.
  - It uses the same Meta app, OAuth callback and token storage as flyer import, so `META_IMPORT_APP_ID` falls back to `META_APP_ID`.
  - It also asks for `pages_manage_posts`, `instagram_content_publish` and `instagram_manage_insights`, with `auth_type=rerequest` so the Page / Instagram picker shows again.
  - After the callback the admin lands back on `/admin/social`.
- **Stored.** Every Page the login shares, and its linked Instagram professional account, becomes a `social_connections` row.
  - The Page token is sealed with `META_IMPORT_TOKEN_KEY` (AES-256-GCM) in `he_private.social_tokens`, as for import.
  - For Instagram accounts connected for posting, the same encrypted value also keeps the long-lived Facebook user token for Instagram lookups.
    Posting and import still use the Page token. Existing connections show **Reconnect to enable Instagram lookups** until reconnected.
  - The granted permissions go in `social_connections.scopes`.
- **Picked.** The admin turns accounts on or off. That's `he_private.social_post_targets`, through `social_post_target_list()` / `social_post_target_set()`.
  - Only accounts connected by an admin can be targets. Promoters' import connections never show up.
- **Posted.** For each platform row, `publishOne` resolves the targets server side (`api/_lib/socialTargets.js`).
  - It posts once per picked account, each with that account's own Page token. The token is opened only right before the Graph call, and never logged or returned.
  - Each account is booked in `he_private.social_post_deliveries` first, so a set is never posted twice to the same account.
  - If one account fails, the others still post. Posting again only retries the failed ones.
- **Missing permission.** A picked account without the publish permission (every connection made for import before this) fails with
  `reconnect_for_posting: … Reconnect with posting permission under Admin → Posting accounts.` and no Graph call is made.
  - The same happens when Meta rejects the token (code 190 and similar).

### Resolution order per platform
1. Picked accounts.
2. The legacy env config (`META_SYSTEM_USER_TOKEN` + `META_PAGE_ID` / `META_IG_BUSINESS_ID` + `META_APP_*`), unchanged.
3. `META_DRY_RUN=1` placeholders.
4. `meta_not_configured`.

- Until the migration is applied, the targets RPC answers 404 and posting behaves exactly as before.
- `META_DRY_RUN=1` still logs every Graph call (tokens redacted), posts nothing and books no delivery.

## Deploy

1. **Database** (Supabase SQL editor, after `20261215000000_admin_social_posting.sql` and `20261219000000_social_flyer_import.sql`):
   - paste `supabase/migrations/20261231200000_admin_posting_targets.sql` (safe to run twice);
   - paste `supabase/deploy/admin-posting-targets/check_admin_posting_targets.sql`. Every `ok` should be `true`;
   - undo if needed: `supabase/deploy/admin-posting-targets/admin_posting_targets_undo.sql`. Connections, tokens and posts stay.
2. **Vercel.** No new variable is required.
   - Needs `META_IMPORT_ENABLED`, `META_IMPORT_STATE_SECRET`, `META_IMPORT_TOKEN_KEY`, the Meta app id/secret and `SUPABASE_SERVICE_ROLE_KEY`, all already there for import.
   - Optional: `META_POSTING_CONFIG_ID`, see Meta step 2.
   - `META_PAGE_ID` / `META_IG_BUSINESS_ID` / `META_SYSTEM_USER_TOKEN` are only a fallback now. Leave them unset.
3. **Meta developer console** (the app import uses):
   1. Add the permissions **`pages_manage_posts`**, **`instagram_content_publish`** and **`instagram_manage_insights`** (Use cases → customize, or App Review → Permissions and Features).
      - Standard Access works right away for people with a role on the app (admins, developers, testers), in Development or Live mode.
      - Anyone else needs **Advanced Access through App Review**, which also needs Business Verification.
   2. Only if the app uses **Facebook Login for Business** (`META_IMPORT_CONFIG_ID` is set): add these permissions to that configuration.
      - Or create a second configuration with them and set its id as `META_POSTING_CONFIG_ID`.
      - With a `config_id` the code sends no `scope`.
   3. **Redirect URI**: no change. It's the import callback `https://highenergy.app/api/social-import/callback`, which must already be in
      Facebook Login → Settings → Valid OAuth Redirect URIs.
   4. The Facebook user who connects needs a Page role that can create content.
      - The Instagram account must be a professional (Business or Creator) account linked to that Page.
4. **Connect.** As an admin: Profile → Posting accounts → *Connect Facebook for posting*.
   - Pick the Pages and Instagram accounts on the Facebook screen and allow posting.
   - Turn on the accounts admin posts should go to.
   - Accounts connected earlier for import show *Needs posting permission* until reconnected this way.
5. **Smoke test.** Optionally set `META_DRY_RUN=1`, redeploy and post a set: each picked account shows `dry_run`. Then remove it and redeploy.
   - `GET /api/social/meta-status` (admin) now includes `posting: { source, targets, ready, needs_reconnect }`.
