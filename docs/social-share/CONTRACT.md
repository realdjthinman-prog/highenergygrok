# Share out: post your own flyers / events to your own Facebook Page and Instagram

Branch `feat/social-share-out`. Backend only; the UI is not built. Deploy steps: [DEPLOY.md](DEPLOY.md).

Social is two-way:
- **Import** (docs/social-import) reads a connected account's posts and turns flyers into events. Unchanged.
- **Share out** (this doc) posts flyers you uploaded, or events you own, to the Pages / IG accounts **you** connected.

Who can share: anyone `he_can_create()` is true for (admin, approved promoter, approved venue).
- They post **only to their own connections**. Admins too: an admin can't post to someone else's account.
- What they can post:
  - **their own events** (admins: any event);
  - **files in their own upload folder** `u/<their user id>/...` (admins: any user folder).
- Admin posting to High Energy's own Page (`/api/social/*`, `META_SYSTEM_USER_TOKEN`) is a separate feature and is unchanged.

Everything goes through the existing import function, `api/social-import/[action].js`. No new Vercel function, so the count
stays at 6 of the Hobby plan's 12.

## Multi-select rules

**Events-only v1 is fine.** `event_ids` / `items: [{event_id}]` work without any `flyer_key`. `flyer_key` support stays in the
backend for later.

| picked | Instagram | Facebook Page |
|---|---|---|
| 1 flyer / event | single image post | single photo post (`/photos`) |
| 2-10 | **one carousel** (2-10 slides, counts as 1 post against IG's 100 posts / 24 h) | **one multi-photo post** (`/photos published=false` × n → `/feed attached_media`) |
| > 10 | refused (`validation`) | refused (same cap so one pick works everywhere) |

Other limits:
- 1-4 accounts per share. One post per account.
- Items keep the order they were picked in. That's the carousel order, the album order and the caption order.
  - Send `items` to control the order across events and uploads.
  - `event_ids` + `flyer_keys` puts all events first, then all uploads.
  - Each list keeps its own order, and the SQL keeps that order too.
- Mix events and uploads freely.
- Same item twice → `validation`.

### Images

Images come **only from our storage**, never from a URL in the request:
- an event's `flyer_url` (R2, the Supabase `flyers` bucket, or a highenergy.app legacy path);
- or your upload key (R2 first, then the Supabase bucket).

Both go through the flyer allow-list in `api/_lib/socialImage.js` `fetchFlyer`.

Every image is re-encoded as **JPEG**. Decision: **pad, never crop, never reject.** Flyer text runs to the edges, so cropping
would cut it off, and most flyers are taller than 4:5, so rejecting them is useless. The padding is a blurred, darkened copy of
the flyer (same look as admin posting's slides).

| target | frame |
|---|---|
| IG carousel | every slide 1080×1350 (4:5). IG crops all slides to the first slide's ratio, so they all get the same one |
| IG single, ratio 4:5 … 1.91:1 | as is (≤ 1440 px wide) |
| IG single, taller than 4:5 (e.g. 9:16 story flyers) | padded to 1080×1350 |
| IG single, wider than 1.91:1 | padded to 1080×566 |
| Facebook | as is (≤ 2048 px), no padding |

Where the rendered files go:
- stored at `social/share/<sha256>-<frame>.jpg`;
- in R2 when `MEDIA_STORAGE=r2`, else in the Supabase `flyers` bucket;
- public, stable and content-addressed: the same flyer + frame is one file. That replaces the original app's 24-hour signed URLs,
  which were never cleaned up.

### Caption

- **Default** (user, 2026-12-08: "captions from the event descriptions"): one block per picked **event**, in the picked
  order, blocks separated by a blank line. Built from the event row only.

  | picked events | block |
  |---|---|
  | one event, has a description | `<events.description, verbatim, trimmed>` + blank line + `<link>` (no title line) |
  | several events, has a description | `<title> · <date>` + newline + `<description>` + newline + `<link>` |
  | any event with an empty description | the earlier built-from-fields block (`socialCaption.eventBlock`): title, date and time, venue, lineup, real ticket tiers (never the generic "General Admission $0"), link |

  - `<link>` is `https://highenergy.app/e/<id>`.
  - The date is the app's short date ("Fri, Dec 11"), with the year only when it isn't this year.
  - **Length:** if the whole default is over Instagram's 2200 characters, the descriptions are trimmed evenly and each cut
    one ends in "…". Texts that fit their even share stay whole. Title lines and links are never dropped. If the fixed parts
    alone are over 2200 (many events), the default is over the limit and `caption_issue` says so. Facebook uses the same text.
  - No hashtags, no AI copy, no invented text.
  - Uploads without an event add nothing, because we know nothing about them that isn't on the image.

  Examples (test fixtures):
  ```
  Doors 9 PM. All night techno.
  No re-entry.

  https://highenergy.app/e/<friday id>
  ```
  ```
  Promo Saturday · Sat, Dec 12
  Saturday house party
  https://highenergy.app/e/<saturday id>

  Promo Friday · Fri, Dec 11
  Doors 9 PM. All night techno.
  No re-entry.
  https://highenergy.app/e/<friday id>
  ```
  ```
  Promo Friday · Fri, Dec 11
  Doors 9 PM. All night techno.
  No re-entry.
  https://highenergy.app/e/<friday id>

  No Desc Sunday
  Sun, Dec 13 at 8 PM
  Hall B
  https://highenergy.app/e/<sunday id>
  ```
- **User caption:** `caption` replaces the default (`""` = no caption).
  - Line breaks are normalised, control characters dropped and whitespace trimmed.
  - Instagram: ≤ 2200 characters and ≤ 30 hashtags. Facebook: ≤ 5000 (our cap).
  - The same caption goes to every account in the share.

## Endpoints

Base: `/api/social-import/`. Auth: `Authorization: Bearer <Supabase access token>`.
- Errors are `{ error: <code>, message }` with the HTTP status below.
- `share-*` answer `503 share_disabled` until `META_SHARE_ENABLED` is on.

### `GET status` (existing, extended)
```json
{ "...import fields": "...",
  "share": { "enabled": true, "dry_run": false, "max_per_day": 25, "max_items": 10, "max_accounts": 4,
             "scopes": { "facebook": ["pages_show_list", "...", "pages_manage_posts", "instagram_content_publish"], "instagram": ["instagram_business_basic", "instagram_business_content_publish"] } },
  "share_enabled": true, "share_dry_run": false, "connect_enabled": true }
```
- `enabled` / `dry_run` (top level) are **import**.
- `share_enabled` / `share_dry_run` are share out, the same values as `share.enabled` / `share.dry_run`.
- `connect_enabled` is true when `POST connect` works: import **or** share is on, and the Meta app is configured.
- So a Profile card that offers Connect / Reconnect should key off `connect_enabled`, not `enabled`.

### `POST share-preview` (creator)
Request:
```json
{ "items": [{ "event_id": "uuid" }, { "flyer_key": "u/<your id>/1733-ab-flyer.jpg" }],
  "connection_ids": ["uuid"],
  "caption": null }
```
- `connection_ids` is optional here.
- `event_ids` + `flyer_keys` arrays also work instead of `items`; events come first then.

Runs every share check without writing anything.

Response:
```json
{ "default_caption": "Promo Friday\nFri, Dec 11 at 9 PM\nClub A\nhttps://highenergy.app/e/<event id>",
  "caption": "…", "caption_length": 123, "caption_issue": null,
  "items": [{ "event_id": "…" }, { "flyer_key": "…" }],
  "kind": { "instagram": "carousel", "facebook_page": "album" },
  "accounts": [{ "id": "uuid", "platform": "instagram", "username": "club_ig", "display_name": "Club", "can_publish": true,
                 "needs_reconnect": false, "missing_scopes": [], "selected": true }],
  "used_24h": 3, "max_per_day": 25, "dry_run": false }
```
`default_caption` in this example is for an event with no description (see Caption).
- `caption_issue` is `null` or `{ code: caption_too_long | too_many_hashtags, message }`.
- With no connections it's checked against Instagram's limits.

### `POST share` (creator)
Request:
```json
{ "connection_ids": ["uuid", "uuid"],
  "items": [{ "event_id": "uuid" }, { "flyer_key": "u/<your id>/x.jpg" }],
  "caption": "optional; omit or null for the default",
  "idempotency_key": "optional, 8-100 of A-Z a-z 0-9 . _ : -",
  "allow_repeat": false }
```
- Send a fresh `idempotency_key` per tap, e.g. a UUID. A retry with the same key returns the first result and never posts twice.
- `allow_repeat: true` skips the duplicate guard: the same items and caption already posted to that account in the last 24 h.

Response (200 even when some accounts failed; check each post):
```json
{ "request_id": "uuid", "replay": false, "caption": "the caption that was posted",
  "posts": [
    { "id": "uuid", "connection_id": "uuid", "platform": "instagram", "username": "club_ig", "kind": "carousel", "status": "posted",
      "permalink": "https://www.instagram.com/p/…/" },
    { "id": "uuid", "connection_id": "uuid", "platform": "facebook_page", "username": "Club Page", "kind": "album", "status": "failed",
      "permalink": null, "error_code": "needs_reconnect", "error": "…" } ],
  "dry_run": true }
```
- `dry_run` is only present when `META_SHARE_DRY_RUN` is on.
- Replay: `{ request_id, replay: true, posts: [{ id, connection_id, platform, status, permalink, error_code, error }] }`.

Order of work:
1. Checks (`social_share_begin` with `check_only`).
2. Caption check.
3. One `social_shares` row per account in `posting`.
4. Images rendered once.
5. Accounts posted one after another; each outcome is recorded as it lands.
   - A post that went out is never recorded as failed.
   - Accounts not reached before the 50 s budget fail with `out_of_time`. Nothing was posted there; share again.

### Reading the share log: RPCs (PostgREST, as the user)
- `rpc/my_shares { p_limit = 50 (max 200), p_before timestamptz = null, p_all = false }`:
  - your rows, newest first;
  - admins can pass `p_all: true` for everyone's;
  - columns: `id, request_id, owner_id, connection_id, platform, username, kind, event_ids, flyer_keys, item_count, caption,
    dry_run, status, permalink, error_code, error, created_at, finished_at`;
  - `status`: `posting | posted | failed | unknown`.
- `rpc/my_share_connections {}`: your non-revoked connections.
  - Columns: `id, platform, auth_kind, account_id, username, display_name, status, can_publish, needs_reconnect, missing_scopes, last_shared_at`.
  - Use it to show Share / Reconnect per account.
- Table `social_shares`: select-only through RLS (own rows; admins all). No client writes.

Notes:
- `my_share_connections().id` is `social_connections.id`, the same id `my_social_connections` returns. Use it in
  `connection_ids`.
- Neither `my_shares` nor `my_share_connections` checks create access. Any signed-in user gets their own rows; users without
  access simply have none. Sharing itself (`share-preview`, `share`) needs `he_can_create`.

`unknown` means a row stayed in `posting` for more than 15 minutes (the function died mid-call). Meta may or may not have
published it: the user should check the account. A later `posted` still wins.

## Error codes

| code | HTTP | when |
|---|---|---|
| `sign_in` | 401 | no / bad token |
| `he_cannot_create` | 403 | not admin / approved promoter / venue |
| `share_disabled` | 503 | `META_SHARE_ENABLED` off |
| `meta_not_configured` | 503 | app id / secret / state secret / token key missing |
| `validation` | 400 | body shape: 0 or > 4 accounts, 0 or > 10 items, duplicates, bad key format, bad idempotency key, bad `return_to` |
| `caption_too_long` | 400 | IG > 2200, FB > 5000 |
| `too_many_hashtags` | 400 | IG > 30 hashtags |
| `connection_not_found` | 404 | not your connection (or gone) |
| `connection_inactive` | 409 | connection revoked / in error |
| `needs_reconnect` | 409 (request) / per post | connection lacks the publish permission (connected before share was on, or declined it), is `reauth_needed`, or Meta answered with a token / permission error during the post |
| `not_found` | 404 | no such event |
| `not_event_owner` | 403 | someone else's event |
| `not_shareable` | 422 | event hidden / removed / cancelled / postponed / discontinued, or has no flyer |
| `flyer_not_yours` | 403 | key outside your `u/<id>/` folder, or not an image |
| `duplicate_share` | 409 | same items + caption already went to that account in the last 24 h (`allow_repeat: true` to post anyway) |
| `share_in_progress` | 409 | another share of yours is still posting |
| `rate_limited` | 429 | more than `META_SHARE_MAX_PER_DAY` posts (default 25, one per account) in 24 h. Failed and dry-run rows don't count |
| per post: `no_flyer` | | a flyer couldn't be loaded from our storage |
| per post: `meta_rate_limited` | | Meta rate limit, or IG's 100 posts / 24 h (`content_publishing_limit` is read before each IG post) |
| per post: `meta_timeout` | | IG still processing the images after the wait. Nothing published; retry later |
| per post: `meta_error` | | other Graph error, e.g. IG container `ERROR`. Nothing is published with fewer slides |
| per post: `out_of_time` | | not reached within the function budget. Nothing posted |

**Offending item.** When one picked item causes the error (`not_found`, `not_event_owner`, `not_shareable`, `flyer_not_yours`),
the response also carries that item:
```json
{ "error": "not_shareable", "message": "This event cannot be shared (hidden, cancelled, postponed, removed or no flyer)",
  "details": { "event_id": "uuid" } }
```
or `"details": { "flyer_key": "u/<id>/…" }`. `details` is only present for these four codes. The first offending item in the
picked order is reported.

## Connect with a return path (`return_to`)

`POST /api/social-import/connect { provider?, return_to? }` (creator):
- `return_to` is carried in the **signed** OAuth state.
- The callback redirects to `https://highenergy.app<return_to>`, adding `?connected=n[&skipped=…]` or `?error=code`. If
  `return_to` already has a query, they are appended with `&`, e.g. `/me/events?share=1&connected=1`.
- Without `return_to`, the behaviour is as before: `META_IMPORT_RETURN_PATH` (default `/import`).
- Allowed (`safeReturnTo`): the paths `/`, `/import`, `/profile`, `/me/events`, `/me/calendar`, `/calendar`, `/create`, each
  optionally followed by `?<key>[=<value>]` pairs. Keys are `[A-Za-z0-9_-]{1,40}`; values are `[A-Za-z0-9._~-]{0,80}`.
- Refused with `400 validation`:
  - absolute URLs and protocol-relative `//…`;
  - backslashes, fragments (`#`), `..`;
  - encoded `/`, `\`, CR or LF;
  - any path not on the list.
- Errors that happen after Meta returns a signed state (access denied, csrf, expired) also go back to `return_to`. A state
  whose signature doesn't check out goes to the default path.

## Reconnect flow

Permissions are stored per connection at connect time (from `/me/permissions`). `he_share_missing_scopes` decides what is
missing:
- Facebook Page: `pages_manage_posts`.
- IG via Facebook Login: `instagram_content_publish`.
- IG via Instagram Login: `instagram_business_content_publish`.

1. `my_share_connections` / `share-preview` show `needs_reconnect: true` and `missing_scopes`. `share` refuses with
   `needs_reconnect` before anything is written.
2. The UI offers **Reconnect**, which is the existing `POST connect` → Meta dialog → `callback`.
   - With `META_SHARE_ENABLED` on, connect asks for the import permissions **plus** `pages_manage_posts` and
     `instagram_content_publish`.
   - It also sends `auth_type=rerequest`, so a permission declined earlier is asked again.
3. The callback upserts the same connection row: new Page token (sealed), new scopes. Import items are untouched.

What forces existing import connections to reconnect:
- **Every connection made before share was switched on.** Their stored scopes lack the publish permission, and their Page token
  was minted without it.
- Anyone who unticks the publish permission in Meta's dialog.
- A token Meta rejects mid-post (code 190 / 102). That one also marks the connection `reauth_needed`, which import shows too.
- A permission error (10 / 200-299) mid-post returns `needs_reconnect` for that post only. The connection isn't marked, because
  import may still work.

With `META_SHARE_ENABLED` off:
- connect asks for exactly the import permissions, as before;
- callback, sync, the webhook and the tick behave as on main.

Connect also works when only share is on (`META_IMPORT_ENABLED` off). Then the callback doesn't subscribe the Page webhook and
doesn't start a sync.

## Duplicate guard vs retries

The 24 h duplicate guard matches rows for that connection with the same content hash and status **`posting`, `posted` or
`unknown`**.
- **Failed rows don't block.** A retry of a failed account with a new idempotency key goes through.
- **`unknown` blocks on purpose.** The outcome is unknown, so the UI should ask "check the account first" and offer
  `allow_repeat: true`.
- **Retrying only the failed accounts:** send just those `connection_ids`, with a new idempotency key. Re-sending the whole
  request would hit `duplicate_share` for the accounts that already posted.

## Dry run

`META_SHARE_DRY_RUN=1`:
- every check runs, rows are written with `dry_run = true`, flyers are fetched and frames rendered;
- **no uploads and no Graph calls**: fake ids, `permalink: null`, `status: posted`;
- dry-run rows skip the daily limit and the duplicate guard;
- it can be combined with `META_IMPORT_DRY_RUN` (fake connections) to click through with no Meta app at all.

## Data and privacy

- **Tokens.** Page / IG tokens stay AES-256-GCM sealed in `he_private.social_tokens`. They're decrypted only inside the share
  call, per account, and never logged or returned.
- **Logs.** Logs carry request ids, user ids and per-post `platform:status:code` only: no captions, URLs or tokens.
- **Meta data deletion** (`social_import_delete_meta_user` clears `meta_user_id`). A trigger then nulls `external_id` and
  `permalink` on that connection's share rows.
- **Disconnect** keeps the share history. Posts stay on Meta until the user deletes them there.
- **Data-deletion / deauthorize** now also answer `GET` / `HEAD` with 200. The signed `POST` is unchanged. See DEPLOY.md.

## Files

- `api/_lib/socialShare.js`: request parsing, caption, frames, image prep, publish, error mapping.
- `api/social-import/[action].js`: `share-preview`, `share`, the status `share` block, and connect / callback with the share flag.
- `api/_lib/socialImport.js`: `META_SHARE_*` env, publish scopes, `auth_type=rerequest`.
- `api/_lib/meta.js`: `createGraph({ host })` for graph.instagram.com. Otherwise reused as is.
- `api/_lib/socialImage.js`: `composeSlide` accepts `{ width, height }`.
- Migration: `supabase/migrations/20261220000000_social_share_out.sql`.
  - Check: `supabase/deploy/social-share/check_social_share_out.sql`.
  - Undo: `supabase/deploy/social-share/social_share_out_undo.sql`.
- Tests:
  - `api/_lib/socialShare.test.mjs` (in `npm test`);
  - `supabase/tests/run_social_share_out.sh` + `social_share_out_test.sql`.
