# Import events from Instagram / Facebook: UI contract

Branch `feat/social-flyer-import`. Backend: migration `20261219000000_social_flyer_import.sql`, `api/social-import/[action].js`,
`api/_lib/socialImport.js` (pure helpers) and `api/_lib/socialImportSync.js` (Graph, storage, sync).

**Who can use it:** admins and approved promoters and venues, the same `he_can_create()` that gates `/create`. Anyone signed in
can still see and disconnect their own connections after losing the role. They just can't connect, sync or draft.

**What the flow looks like:**
1. **Connect:** Connect Facebook → Meta's dialog → back to `/import?connected=N`.
2. **Sync:** connected accounts are synced on connect, by the Facebook Page webhook, by the daily cron, and by **Sync now**.
3. **Review the list:** `list_import_items` shows the posts our classifier thinks are flyers, each with a "Make this an event?"
   card. Each card offers **Make event** or **Dismiss**.
4. **Make event:** `POST /api/social-import/draft` runs the existing flyer analysis (analyse-flyer) on our copy of the image.
   It returns the same JSON that `/create` already maps into the form. The user reviews it and publishes through the normal
   create path (`submit_flyer`).
5. **Link:** after publishing, `link_import_item_event(item, event)` marks the item published. It also stores the IG / FB link
   on the event (`events.instagram_post_url` / `facebook_post_url`), but only when that field is empty.

**Rules (same as the flyer flow):**
- Event fields come only from the flyer analysis. The post caption is shown for context but is never merged into the form.
- Only the year may be inferred (analyse-flyer already flags this with `year_inferred`).
- Nothing is invented.

**Feature flag:** while `META_IMPORT_ENABLED` is unset, `GET /api/social-import/status` returns `enabled: false`. Hide the entry
point in that case.

## Errors

**HTTP endpoints** return `{ error: <code>, message }`.

**RPCs** raise a PostgREST error. The stable code is in `error.details`, the same convention as roles-badges:
- `supabase.rpc(...)` → `error.details`
- SQLSTATE → `error.code`

| code | where | meaning / UI copy |
|---|---|---|
| `sign_in` (401) | all | not signed in |
| `he_cannot_create` (403) | connect, sync, draft, `import_item_for_draft` | "Only admins and approved promoters or venues can import events. Ask for access from your profile." (link to the role request) |
| `gate_unavailable` (502/503) | connect, sync, draft | access check failed; try again |
| `import_disabled` (503) | connect, sync, draft | feature is off |
| `meta_not_configured` (503) | connect, sync | env missing (admin problem) |
| `provider_unavailable` (400) | connect `provider: instagram` | Instagram Login not set up; use Facebook |
| `validation` (400) | all | bad input |
| `not_found` (404) | item / connection RPCs, draft, disconnect | not yours or gone |
| `too_soon` (429) | sync | synced < 2 min ago |
| `no_media` (422) | draft | our image copy is missing |
| `analysis_failed` (502) | draft | analyse-flyer failed; offer "upload the flyer instead" (normal `/create`) |
| `already_published` (409) | dismiss, draft | item already became an event |
| `already_linked` (409) | link | item linked to a different event |
| `not_event_owner` (403) | link | event isn't yours |
| `not_dismissed` (409) | restore | only dismissed items restore |

**Callback redirect errors** come back as `META_IMPORT_RETURN_PATH?error=<code>`:

| code | UI copy |
|---|---|
| `access_denied` | "You cancelled the Facebook dialog." |
| `csrf` / `bad_state` / `state_expired` | "That sign-in link expired, try again." |
| `no_pages` | "We didn't find a Facebook Page you manage. Instagram needs to be a Business/Creator account linked to a Facebook Page." |

**`no_pages` diagnostics.** When `me/accounts` returns no usable Page, the callback looks for Pages through the user's
business portfolios: `me/businesses`, then `{business-id}/owned_pages` and `{business-id}/client_pages`. A Page listed there
without an `access_token` gets one from `GET /{page-id}?fields=access_token,…` with the user token. Pages are de-duplicated by
id. The fallback is capped: 2 result pages per edge, 5 businesses, 10 token lookups, 20 s in total. If there is still nothing,
the redirect is `/import?error=no_pages&missing=<scopes>`. `missing` lists which of `pages_show_list`, `business_management`,
`pages_read_engagement` and `instagram_basic` Facebook did **not** grant (comma-joined). The frontend's `parseReturn` ignores
`missing`. The server log line `callback_no_pages` has the granted and declined scopes and the counts (me/accounts, businesses,
business pages, Pages found, Pages without a token). It has no tokens.
| `no_account`, `meta_error`, `no_code`, `db_error` | "Facebook didn't finish connecting, try again." |
| `account_taken` | "This account is already connected by another High Energy user." |
| `he_cannot_create` | as above |
| `import_disabled`, `meta_not_configured` | feature is off |

**Connect asks again (`auth_type=rerequest`).** As on the original site, the Facebook dialog URL always carries `auth_type=rerequest`
(with `scope`, or with `config_id`), so Facebook shows the permission and Page / Instagram selection screens again on every connect.

**Granular scopes.** `debug_token` also returns `data.granular_scopes`: the Pages, businesses or IG accounts each permission was granted
for. `diag.granular` records, per scope, how many `target_ids` it has, or `'all'` when there is no `target_ids` key (granted for
everything). Counts only, never ids. When `me/accounts` has no usable Page:
1. Page ids in the `target_ids` of `pages_show_list` / `pages_read_engagement` are fetched directly (`{id}?fields=` the Page fields,
   user token; at most 10, inside the 20 s budget).
2. If `me/businesses` is empty, the `target_ids` of `business_management` are used as the businesses to search.
The `callback_no_pages` log line adds `granular`, `granular_page_targets`, `granular_page_lookups`, `granular_business_targets` and
`businesses_from_granular`.

Success: `?connected=<n>` (n accounts, e.g. 2 = the Page plus its Instagram account), optionally `&skipped=account_taken,...`.

## HTTP endpoints (`Authorization: Bearer <supabase access token>`)

### `GET /api/social-import/status` (signed in)
Response:
```
{ enabled, dry_run, configured, missing: [env names], providers: ['facebook'] | ['facebook','instagram'],
  classifier: 'vision'|'heuristic', webhook_ready, graph_version }
```

### `POST /api/social-import/connect` (creator)
Body `{ provider?: 'facebook' (default) | 'instagram' }`. Response `{ url, provider, expires_in: 600, dry_run? }`.
- Call it with `fetch` (same origin, so the CSRF cookie `he_si_csrf` is stored). Then do `window.location.assign(url)`.
- Don't open the URL in a new tab from another origin: the cookie has to be present when Meta redirects back.
- `instagram` works only when `providers` includes it (Instagram Login, optional). Otherwise Instagram is connected through
  Facebook.

### `GET /api/social-import/callback` (Meta redirects here)
Not called by the UI. It ends with a 302 to `META_IMPORT_RETURN_PATH` (default `/import`), with `?connected=` or `?error=` (see
above). The UI route `/import` should read those params, show a toast and clean the URL.

### `POST /api/social-import/sync` (creator)
Body `{ connection_id?: uuid }`, which syncs all of your active connections when omitted. Response:
```
{ results: [{ id, platform, status: 'ok'|'error'|'reauth_needed'|'skipped_no_access', fetched, new, flyers, skipped, more, error?, item_errors? }], dry_run? }
```
- `429 too_soon` when every connection synced less than 2 minutes ago.
- Takes up to ~45 s (image copies plus classification). Show a spinner, then reload the list.
- `more: true` means some posts are left for the next run.

### `POST /api/social-import/draft` (creator, owner of the item)
Body `{ item_id: uuid, media_index?: int (default cover_index; for carousels let the user pick the slide), refresh?: bool }`.
Response:
```
{ item_id, status: 'drafted', cached: bool, media_index,
  analysis: <the analyse-flyer response, unchanged: title, event_date, start_time, end_time, end_date, event_dates, venue, ...,
             entertainers, promoters, hosts, matches, raw_date_text, year_inferred, needs_review, confidence, warnings, ...>,
  flyer: { key, url, mime, width, height, sha256 },       // our copy, in the user's own u/<uid>/ folder
  source: { platform, permalink, caption, posted_at, source_column: 'instagram_post_url'|'facebook_post_url' } }
```
- A repeat call returns the cached analysis (`cached: true`, no new Grok call) unless `refresh: true` or another `media_index`.
- **Create flow wiring.** Open `/create` in "imported" mode. Most of it is a refactor of `analyzeFlyer()` in
  `CreateEvent.jsx` so it takes data that already exists:
  1. Pass `analysis` through the existing `data → nextForm / setTiers / setEntertainers / setDateMeta / applyMatches` code.
     Skip the upload and the analyse-flyer call.
  2. Use `flyer.url` as the preview.
  3. For publishing, either send `flyer.url` as `flyer_url` (the key is already in the user's own upload folder, so the
     ownership, fingerprint and cleanup rules all accept it), or `fetch(flyer.url)` to a Blob and go through the normal upload.
     The first avoids a second upload.
  3b. Pass the stored copy's path to `submit_flyer` as `p_event.storage_paths: [flyer.key]`, whether or not fingerprinting
     worked. See "Storage cleanup" below.
  4. After a successful publish, call `link_import_item_event(item_id, new_event_id)`.
  5. Show `source.caption` read-only ("From your post"), plus a link to `source.permalink`.

### `POST /api/social-import/disconnect` (owner or admin)
Body `{ connection_id }`. Response:
```
{ id, status: 'revoked', items_deleted, images_deleted, meta_revoked: bool, meta_note }
```
- Deletes the token and every item that did not become an event, along with our image copies, except copies an event or
  event_media still uses (see "Storage cleanup" below).
- Items that became events stay, as does the link stored on the event.
- For Pages, the app's webhook subscription is removed. Tell the user they can also remove "High Energy" under Facebook
  Settings → Business Integrations.

## RPCs (supabase-js, signed in)

### `my_social_connections()`
Returns rows:
```
{ id, platform: 'instagram'|'facebook_page', auth_kind: 'facebook_login'|'instagram_login', account_id, username, display_name,
  page_id, status: 'active'|'reauth_needed'|'error', token_expires_at, data_access_expires_at, last_synced_at, last_sync_error,
  sync_requested_at, created_at, counts: { new, new_other, dismissed, drafted, published } }
```
- Revoked connections are not listed.
- There is **no token** in any row, and none can be read from any table.
- `status = 'reauth_needed'` (or `data_access_expires_at` within 7 days): show **Reconnect**, which calls `connect` again and
  updates the same row.

### `list_import_items(p_status = 'new', p_connection_id = null, p_include_other = false, p_limit = 50, p_before = null, p_all = false)`
Returns rows:
```
{ id, connection_id, owner_id, platform, media_id, source: 'post'|'story', media_type, permalink, caption,
  media: [{ key, url, mime, width, height, sha256, child_id, media_type }], cover_index, posted_at, flyer_score, is_flyer,
  classify_method: 'heuristic'|'vision', classify_reason, status, event_id, has_analysis, drafted_at, published_at, account_username }
```
- `p_status`: `new | dismissed | drafted | published | all`.
- Non-flyers are hidden unless `p_include_other`. Offer an "Show other posts" toggle, since the classifier can miss.
- Newest first. Page with `p_before = <posted_at of the last row>`.
- `p_all` works for admins only and lists everyone's items.
- `media[].url` is our permanent copy. Never use Instagram CDN links: they expire.
- Stories (`source: 'story'`) disappear from Instagram after 24 h. Our copy stays.

### Item actions
- **`dismiss_import_item(p_item_id)`** → `{ id, status: 'dismissed' }`.
- **`restore_import_item(p_item_id)`** → `{ id, status: 'new' | 'drafted' }`.
- **`link_import_item_event(p_item_id, p_event_id)`** → `{ id, status: 'published', event_id, source_link_set }`. The caller must
  own the item and the event (or be an admin). It never overwrites an existing `instagram_post_url` / `facebook_post_url`.
- **`import_item_for_draft(p_item_id)`** is what `/draft` uses. The UI doesn't need it.

### `social_import_deletion_status(p_code)`
Public (anon). Returns `{ status: 'completed'|'received'|'unknown', ... }`, backing the Meta data deletion status page
(`GET /api/social-import/deletion-status?code=`).

## Suggested screens
1. **Profile → Connected accounts** (creators only):
   - Connect Facebook / Instagram button.
   - A list from `my_social_connections` showing username, status, last sync and counts.
   - Per row: **Sync now**, **Reconnect** (when needed), **Disconnect**.
2. **`/import`: "Make these events?"**
   - Cards from `list_import_items()` showing the cover image, caption excerpt, posted date and a link to the post.
   - Each card has **Make event** (→ draft → `/create`) and **Dismiss**.
   - Tabs: New, Drafted, Dismissed, Published. A "Show other posts" toggle.
   - Empty state: "We check your accounts when you connect, when you post on your Facebook Page, and once a day. New
     Instagram posts show up on the next check, or tap Sync now."
3. A badge with `counts.new` on the nav entry.

## Storage cleanup of imported flyer copies

The import copies each post's images into the owner's folder (`u/<uid>/social-ig-…` / `social-fb-…`). Two rules keep those
copies safe. Both are applied by `20261219000000_social_flyer_import.sql`.

### 1. `discard_uploads` is safe for imported flyers
The create page calls `discard_uploads(p_paths)` when `submit_flyer` answers `duplicate` or `nothing_new`, or when the user
cancels an "ask". For imported flyers the UI can call it exactly as for normal uploads. Don't special-case it.

How it's safe:
- `discard_uploads` still queues the path in `public.storage_cleanup`, with the same return count as before.
- The daily sweep (`api/storage-sweep.js` → `storage_cleanup_due`) asks `he_storage_referenced(path)` before deleting.
- `he_storage_referenced` now also counts a path that appears in any `social_import_items.media[].key`, whatever the item's
  status (new, dismissed, drafted or published; a dismissed item can be restored).
- The queued row is closed with `kept_reason = 'still referenced'`, and the file stays.

The import's own lifecycle deletes these files:
- **When:** on disconnect (`POST /api/social-import/disconnect`) and on Meta data deletion / deauthorize.
- **Which items:** the non-published items of the connection are deleted.
- **Which files:** `social_connection_disconnect` returns `storage_keys` only for copies that nothing uses any more. It leaves
  out a copy still used by:
  - a published item of that connection,
  - an event (`flyer_url`, `flyer_media_url`, `flyer_storage_paths`),
  - `event_media` (url, poster, storage_paths; rejected rows don't count).

  The API deletes the returned keys from storage right away.
- **Queued rows:** open `storage_cleanup` rows for those unused keys have their 24 h grace period ended, so the next sweep
  removes anything the API's best-effort delete missed.

Undo (`social_flyer_import_undo.sql`) restores main's `he_storage_referenced` (events + event_media only).

### 2. Tracking the stored copy on the event without a fingerprint: `p_event.storage_paths`
`submit_flyer` records the files of the posted flyer in `events.flyer_storage_paths` / `event_media.storage_paths` only from
`p_fp.storage_paths`. When `/api/fingerprint` fails and the UI sends `p_fp: null`, the imported copy was never recorded. Then,
when the event's flyer is later replaced (or a promo flyer removed), the old file is never queued for cleanup.

New, backward-compatible input: **`p_event.storage_paths`**, a JSON array of storage paths, inside the existing `p_event`
object.

```js
supabase.rpc('submit_flyer', {
  p_event: { ...event, storage_paths: [flyer.key] },   // imported: the stored copy's key
  p_fp: fp /* or null when fingerprinting failed */,
  ...
})
```

- **Signature unchanged.** `submit_flyer` keeps its 7-argument signature. The migration moves the original function to
  `he_private.submit_flyer_core` and puts a wrapper with the same name and signature in `public`.
  - The wrapper merges `p_event.storage_paths` into `p_fp.storage_paths`. If `p_fp` is null, it builds an unsigned
    `{storage_paths}` that stores no fingerprint.
  - Then it calls the original.
  - Calls without the key behave exactly as before. An 8th parameter wasn't possible: PostgreSQL would make 7-argument calls
    ambiguous.
- **Own folder only.** Only paths matching `^u/<auth.uid()>/<file>$` are kept. Other users' folders, `..`, subfolders and
  legacy paths are ignored silently.
- **Not stored as event data.** `publish_event` ignores unknown `p_event` keys, so `storage_paths` never becomes an events
  column.
- **Where it's recorded:**
  - new event → `events.flyer_storage_paths`;
  - promo flyer / pending → `event_media.storage_paths`;
  - replace primary → the new file's paths.
- **Answers that save nothing** (`duplicate`, `nothing_new`, `ask`) record nothing. The UI's `discard_uploads` call is then
  harmless for imported copies (rule 1).
- **Undo** drops the wrapper and moves the original `submit_flyer` back to `public`.
