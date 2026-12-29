# Admin social posting — API contract

Backend implemented on branch `feat/admin-social-posting` (STEP 2). Deploy steps: `DEPLOY.md`. Section 0 lists every change from the STEP 1 contract; where a later section disagrees with section 0, section 0 wins.
Rebuild: `realdjthinman-prog/highenergygrok`.

This is an **admin-only** tool: an admin filters events (venue, promoter, DJ, date; filters combine), picks and reorders them into a set, previews one flyer per slide, and posts or schedules the set to the brand Facebook Page (multi-photo post) or Instagram Business account (single image or carousel). A Tuesday cron builds a weekend roundup draft (Thu–Sun, America/Detroit) that the admin must approve before it posts.

Instagram removal from the public share arc is UI work and is out of scope here.

---

## 0. Changes from the STEP 1 contract (read this first, UI bot)

1. **Caption is built in JS, not SQL.** `social_build_caption` RPC does **not** exist. Use `POST /api/social/caption { event_ids, include_hashtags }` → `{ caption, length, instagram_ok }`. Same builder (`src/lib/socialCaption.js`, `buildCaption(cards, { includeHashtags, origin })`) can be imported by the UI for an instant preview from `social_event_cards`. Posting uses the set's `caption` override when it is non-empty, otherwise the auto caption built at post time.
2. **One function file**: `api/social/[action].js` serves every `/api/social/*` URL (Vercel Hobby 12-function limit). URLs unchanged.
3. **`social_update_set` has one more parameter**: `p_caption_auto boolean default false`. `true` clears the override (back to auto). Passing `p_caption` sets the override. Saving clears `needs_review` and re-hashes.
4. **`social_create_set(p_name, p_event_ids, p_filter, p_include_hashtags, p_caption default null)`** — optional caption override at create.
5. **Post-now goes through `social_post_begin` (service role, called by `/api/social/post`)**: it claims due `scheduled` rows (e.g. an approved-now roundup) or inserts `{set}:{platform}:{kind}:now` (`:now-2`, `:now-3`… on retry after a failure). A second click, or a post-now while the same platform is scheduled later, is `409 conflict` and Graph is never called. A posted platform can never post again.
6. **Carousel child failure fails the whole post** (the original silently posted fewer flyers). Same for a Facebook album photo.
7. **Dry run** (`META_DRY_RUN=1`): Graph calls are logged and returned in `results[].calls`; nothing reaches Meta; the row is closed as `failed` with `error: "dry_run: …"` (never `posted`), so a real post is still possible afterwards.
8. **`/api/social/slide`** needs the admin `Authorization` header like every other action, so it cannot be an `<img src>`. Use the URLs from `POST /api/social/preview` (public R2 URLs) for `<img>`.
9. **`/api/social/post` response**: `{ set_id, set_status, posts: [social_post_status rows], results: [{ id, platform, status, external_id?, permalink?, error?, warning? }], dry_run? }`. HTTP 200 even when a platform failed; check `results[].status`.
10. **Tick** claims at most 2 posts per run (60 s limit), marks rows stuck in `posting` > 15 min as `failed` (`interrupted: … check the Page / Instagram before posting again`), and requeues an Instagram publishing-limit hit one hour later.
11. **Roundup**: Thu–Sun (`weekend_start` is the Thursday, `weekend_end = weekend_start + 3`). Built on Tuesday from 09:00 Detroit. Catch-up: Wednesday all day, or Thursday before the first shareable Thursday event starts (all day Thursday if none have a start time). Never builds Friday or later. Max 10 events, ordered by day, start time, title. Name is `This weekend, {Mon D}` using the Thursday. `social_roundup_ensure` returns `created | exists | skipped | empty`. `social_roundup_approve(…, 'now')` → then `POST /api/social/post { set_id }` claims those rows (or the next tick does).
12. **Content drift**: if an event in a scheduled set changes (title, date, time, venue, flyer, lineup, tiers, status) the tick fails that row with `needs_review: …`, flags the set `needs_review`, and notifies admins (`notifications.kind = 'social_needs_review'`). `POST /api/social/post` returns `409 needs_review`. Fix: `social_update_set(id)` (re-save), then post/schedule again.
13. **Error codes** (HTTP from Vercel; RPC message prefix from Supabase): `validation` 400, `unauthorized` 401, `forbidden` (`Admins only`, SQLSTATE 42501) 403, `not_found` 404, `conflict` / `needs_review` / `not_ready` / `not_approvable` 409, `no_flyer` / `event_not_shareable` 422, `not_configured` 500. Per-post errors inside `results[].error`: `meta_invalid` (token/permission — fix in Business Manager), `meta_rate_limited`, `meta_timeout`, `meta_error`, `meta_not_configured`, `validation` (e.g. caption over 2200 for Instagram), `no_flyer`.
14. **`social_filter_options`** returns `{ venues: [{id,name,count}], promoters: [...], djs: [...] }` (no date facet; dates are a range picker); counts on one dimension apply the other dimensions' filters (not its own). Zero-count options are omitted. **`social_search_events`** returns at most 100 cards ordered by day, start time, title.
15. **`caption_edited`** (boolean on the set, also in `social_get_set`). False until the admin saves a non-empty `p_caption`. `p_caption_auto: true` (or an empty `p_caption`) clears it. Auto captions are not stored (`caption` is null); they are built at post time and by `POST /api/social/caption` from the current item order. **`social_reorder_set`**: if `caption_edited` is false, `caption` stays null so the next caption/post uses the new order — after reorder, the UI should call `POST /api/social/caption` (or `buildCaption` from `src/lib/socialCaption.js`) with the new `event_ids` to refresh the box. If `caption_edited` is true, the hand-typed caption is left alone.
16. **Ticket line** in the caption uses `ticket_price_raw` when present (flyer text copied exactly, e.g. `FREE BEFORE 10PM`). Otherwise structured tiers: the printed label, plus a `$` price only when the stored price is > 0. Never append `(Free)` or invent `Free` from a null or a 0 that was not printed. The invented legacy `General Admission / $0 / 100` tier is omitted.

---

## 1. Auth

Every path below is **admins only**, checked against `public.app_admins` in the database.

| Caller | How it is checked |
|---|---|
| Supabase RPCs | Each function starts with `he_require_admin()`. That is true only for a signed-in user in `app_admins`, the SQL editor, or `service_role`. Non-admins get Postgres `42501` (`Admins only`). |
| Vercel `api/social/*` (browser) | `Authorization: Bearer <Supabase access token>`. The function loads the user, then calls `he_is_admin`. `401` if there is no user, `403` if they are not an admin. |
| Vercel cron (`/api/social/tick`) | `Authorization: Bearer <CRON_SECRET>` only. Uses `SUPABASE_SERVICE_ROLE_KEY` to call claim RPCs. Never called from the browser. |

- RLS: `anon` and non-admin `authenticated` have **no** grants on the new tables. Admins may `select` their rows. All writes go through RPCs or the service role.
- Meta tokens never leave the server. They are Vercel env vars only, never columns, never returned in JSON.
- Admin actions are written to `admin_audit_log` through `he_audit` (`social_create`, `social_update`, `social_reorder`, `social_schedule`, `social_cancel`, `social_post`, `social_roundup_approve`).

Error envelope (Vercel and, where a function can shape it, RPC):

```json
{ "error": "not_admin", "message": "Admins only" }
```

| `error` | HTTP | When |
|---|---|---|
| `unauthenticated` | 401 | Missing or expired session |
| `not_admin` | 403 | Signed in, not in `app_admins` |
| `unauthorized` | 401 | Cron called without `CRON_SECRET` |
| `validation` | 400 | Bad ids, empty set, date order, more than 10 items for Instagram, unknown platform |
| `not_found` | 404 | Set, event or post does not exist |
| `conflict` | 409 | Already posting or posted for this idempotency key; a roundup for this weekend already exists |
| `needs_review` | 409 | Roundup content changed after it was drafted; admin must review before approve |
| `not_approvable` | 409 | Roundup is not a draft, or a manual set was sent to the roundup-approve RPC |
| `not_ready` | 409 | Trying to post or schedule a roundup that has not been approved |
| `no_flyer` | 422 | An item has no flyer, so it cannot be composed or posted |
| `event_not_shareable` | 422 | Hidden, discontinued, removed, cancelled or postponed (roundup and default search drop these; a manual set that still holds one fails at post time) |
| `meta_not_configured` | 503 | A required `META_*` env var is missing |
| `meta_invalid` | 503 | The system-user token was rejected by Graph |
| `meta_rate_limited` | 429 | Instagram `content_publishing_limit` is exhausted |
| `meta_error` | 502 | Any other Graph failure (message is the Graph error, truncated) |

---

## 2. Tables

Additive, idempotent migration. No tokens in any column.

### 2.1 `social_sets`

One share set: a named, ordered list of events plus the last filter, the caption and post state.

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` pk, default `gen_random_uuid()` | |
| `kind` | `text not null` | `manual` or `roundup` |
| `name` | `text not null` | e.g. `"This weekend"` or `"Club Caribbean, Dec 12"` |
| `status` | `text not null default 'draft'` | `draft` \| `scheduled` \| `posting` \| `posted` \| `failed` \| `cancelled`. `cancelled` is set when a schedule is cancelled (the listed set of statuses plus this one). |
| `filter` | `jsonb not null default '{}'` | Last filter used to search, for display only. Shape: `{ "venue_ids": uuid[], "promoter_ids": uuid[], "dj_ids": uuid[], "date_from": "YYYY-MM-DD", "date_to": "YYYY-MM-DD" }` |
| `caption_edited` | `boolean not null default false` | True only when the admin typed the caption. Auto captions stay `caption = null` and follow set order. |
| `caption` | `text` | Built from flyer fields. Admin may edit before post. |
| `include_hashtags` | `boolean not null default false` | Hashtags stay off unless the admin turns them on. |
| `platforms` | `text[] not null default '{}'` | Intended targets, set at schedule or post time: `facebook`, `instagram`. |
| `scheduled_for` | `timestamptz` | When a schedule is active. |
| `weekend_start` | `date` | Roundups only: the Thursday of that weekend (Thu–Sun). Unique among `kind = 'roundup'` rows. |
| `content_hash` | `text` | Hash of ordered event ids plus each event's title, date, venue and flyer url. Rechecked at approve and post. |
| `needs_review` | `boolean not null default false` | True when a later hash does not match (lineup or flyer changed). |
| `approved_at` | `timestamptz` | Roundups must be approved before post or schedule. |
| `approved_by` | `uuid` | `auth.users` |
| `created_by` | `uuid` | Admin who created it; cron-created roundups are null. |
| `created_at` | `timestamptz not null default now()` | |
| `updated_at` | `timestamptz not null default now()` | |

Indexes: `(status, scheduled_for)`, unique `(weekend_start)` where `kind = 'roundup'`.

### 2.2 `social_set_items`

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` pk | |
| `set_id` | `uuid not null references social_sets(id) on delete cascade` | |
| `event_id` | `uuid not null references events(id)` | |
| `sort_order` | `int not null` | 1-based. This is the slide order. |
| `created_at` | `timestamptz not null default now()` | |

Unique `(set_id, event_id)` and unique `(set_id, sort_order)`.

### 2.3 `social_posts`

One row per platform attempt. A set posted to Facebook and Instagram produces two rows.

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` pk | |
| `set_id` | `uuid not null references social_sets(id)` | |
| `platform` | `text not null` | `facebook` or `instagram` |
| `kind` | `text not null` | `photo` (single IG or FB), `carousel` (IG, 2–10), `album` (FB multi-photo) |
| `status` | `text not null default 'scheduled'` | `scheduled` \| `posting` \| `posted` \| `failed` \| `cancelled` |
| `scheduled_for` | `timestamptz` | Null means post-now (claimed immediately). |
| `caption` | `text` | Snapshot at post time. |
| `event_ids` | `uuid[] not null` | Ordered snapshot. |
| `external_id` | `text` | Graph post or media id. |
| `permalink` | `text` | Public URL once published. |
| `error` | `text` | Last Graph or composition error. |
| `idempotency_key` | `text not null unique` | `{set_id}:{platform}:{kind}:{run}` where `run` is `now` or the scheduled timestamp (UTC, minute precision). A retry with the same key returns the existing row and never posts twice. |
| `attempt` | `int not null default 0` | |
| `claimed_at` | `timestamptz` | Set under a row lock when the cron or post-now path starts work. |
| `created_by` | `uuid` | |
| `created_at` | `timestamptz not null default now()` | |
| `posted_at` | `timestamptz` | |

Index: `(status, scheduled_for)` for the due-work query.

---

## 3. Split of work

| Piece | Where | Why |
|---|---|---|
| Filter options, event search, set CRUD, reorder, caption build, schedule row, cancel schedule, roundup fetch, approve-as-schedule, claim due posts, connection of status rows | **Supabase RPCs** (`social_*`) | Data and admin checks already live in the database (`he_require_admin`, RLS, `he_audit`). |
| Preview image URLs (compose + upload to R2), post now, post status (refresh from Graph), Meta connection check, the scheduler and the Tuesday roundup tick | **Vercel `api/social/*` functions** | Need `sharp`, R2, and the Meta token (server-only env). Postgres cannot call Graph. |
| Tuesday draft + due scheduled posts | **One Vercel cron**, `GET /api/social/tick`, every 15 minutes | Vercel crons are UTC, so a single Tuesday-14:00 cron would drift under daylight time. The tick function uses `America/Detroit`. `pg_cron` is not used: posting needs Node, sharp and the token, which live on Vercel. Existing pattern: `api/storage-sweep.js` + `CRON_SECRET`. |

Files (STEP 2):

- `supabase/migrations/20261215000000_admin_social_posting.sql` (tables, RLS, admin + service RPCs)
- `api/social/[action].js` (meta-status, caption, preview, slide, post, status, tick)
- `api/_lib/meta.js` (Graph client), `api/_lib/socialImage.js` (sharp + R2), `src/lib/socialCaption.js` (caption)
- `vercel.json`: function config + cron `*/15 * * * *` → `/api/social/tick`
- Tests: `supabase/tests/run_admin_social_posting.sh`, `src/lib/socialCaption.test.mjs`, `api/_lib/meta.test.mjs`, `api/_lib/socialImage.test.mjs`, `api/_lib/socialAction.test.mjs`

Client calls RPCs through the existing Supabase client (user JWT). Client calls Vercel with the same JWT in `Authorization`.

---

## 4. Filters and shareable events

Filters **combine with AND**. Within one dimension, ids are **OR**.

| Filter | Matches |
|---|---|
| `venue_ids` | `events.venue_id` in the list |
| `promoter_ids` | a row in `event_people` with `role = 'promoter'` and `person_id` in the list |
| `dj_ids` | a row in `event_people` with `role = 'entertainer'` and `person_id` in the list. "DJ" here means anyone listed as an entertainer (DJs, MCs, singers, and so on — that is the lineup role that holds them). The response label is still `"DJs"`. |
| `date_from`, `date_to` | inclusive calendar dates in `America/Detroit`, compared with `he_event_day(event_date)` (a `YYYY-MM-DD` key). `date_from` after `date_to` is `validation`. |

Default when no dates are sent: **today (Detroit) onward**.

A candidate event is **shareable** when all of these hold:

- `removed_at` is null, not hidden, not discontinued
- `status` is not `cancelled`, `postponed` or `removed`
- it has a `flyer_url`

Search and the Tuesday roundup only return shareable events. A set may still hold a later-cancelled event; post and preview then return `event_not_shareable` or `no_flyer` for that item.

Cap: **10 events per set**. Instagram carousels are 2–10; a single item is a normal IG post. Facebook uses the same cap in this version so one set can go to both platforms.

---

## 5. Caption rules

Built only from stored flyer fields. No invented hook, vibe, call to action, "Free", or "link in bio".

Each event contributes, omitting empty lines:

1. Title (`eventTitle`)
2. Date and time, same wording the card uses (`formatDay` + `formatTimeRange`, America/Detroit)
3. Venue and city
4. `"With "` plus lineup names as printed (`event_people.raw_name` or `people.name`), entertainers first, then promoters if present
5. Printed ticket line: `ticket_price_raw` when present (exact flyer wording, e.g. `FREE BEFORE 10PM`); otherwise the printed label and a `$` price only when the stored price is > 0. Never append `(Free)` or invent `Free` from a null or a 0 that was not printed
6. The event link: `{origin}/e/{id}`

Events are listed in set order, separated by a blank line. Hashtags are **off** by default. If `include_hashtags` is true, a last line of hashtags is built only from printed venue and lineup names (spaces and punctuation stripped, `#` prefixed). No genre or brand tags are added.

The admin can edit the caption in the set; posting uses the stored text, not a regenerated one, unless they ask to rebuild.

---

## 6. Image composition

The flyer is shown **whole**, letterboxed on a blurred copy of itself. It is never cropped and never enlarged past its own size (scale ≤ 1). No title, date or brand banner is drawn on the image — the flyer is the image. (The original added a header and footer; that is dropped so the post matches the flyer.)

| Size | Pixels | Use |
|---|---|---|
| `feed` | 1080×1350 (4:5) | Instagram feed / carousel, and the Facebook album. Every slide is the same ratio so Instagram does not crop children to the first image. |
| `story` | 1080×1920 | Preview and download. Story *posting* is not in this version. |

Where it runs: a Vercel function using **sharp** (already a dependency of `api/flyer.js`). It fetches the flyer through the existing flyer pipeline (R2 first, then the legacy origin or the Supabase bucket), composes the canvas, and writes a JPEG to R2.

Object keys, public and stable:

```
social/slides/{event_id}/{flyer_hash}-feed.jpg
social/slides/{event_id}/{flyer_hash}-story.jpg
```

`flyer_hash` changes when the flyer file changes, so a new flyer gets a new URL and old previews are left alone. The public URL is `{R2_PUBLIC_BASE}/{key}`. Meta is given these URLs at publish time (not 24-hour signed URLs). Preview and post share the same objects; a cache hit skips composition.

`GET /api/flyer` stays as the generic resize proxy. Composition is a new `api/social/` function so the flyer proxy's allow-list does not have to change.

---

## 7. RPCs

All `security definer`, `he_require_admin()` first, granted to `authenticated` and `service_role`. Parameter names use the existing `p_` prefix. Dates are `YYYY-MM-DD`. UUIDs are strings in JSON.

The filter object used in several calls:

```json
{
  "venue_ids": ["3b2c8c1e-1111-4b77-9a01-aaaaaaaaaaa1"],
  "promoter_ids": ["7aa1c0d2-2222-4b77-9a01-bbbbbbbbbbb2"],
  "dj_ids": ["9cc3d1e4-3333-4b77-9a01-ccccccccccc3"],
  "date_from": "2026-12-11",
  "date_to": "2026-12-13"
}
```

Empty arrays and omitted keys mean "no filter on that dimension".

### 7.1 `social_filter_options(p_filter jsonb default '{}')`

Faceted lists. Counts on one dimension respect the other selected filters, so ticking a venue updates promoter and DJ counts.

```json
{
  "venues": [
    { "id": "3b2c8c1e-1111-4b77-9a01-aaaaaaaaaaa1", "name": "Club Caribbean", "count": 4 }
  ],
  "promoters": [
    { "id": "7aa1c0d2-2222-4b77-9a01-bbbbbbbbbbb2", "name": "High Energy Sound", "count": 2 }
  ],
  "djs": [
    { "id": "9cc3d1e4-3333-4b77-9a01-ccccccccccc3", "name": "DJ Pressure", "count": 3 }
  ]
}
```

Options with `count = 0` under the current filter are omitted. Sorted by name.

### 7.2 `social_search_events(p_filter jsonb default '{}')`

Shareable events matching the filter, oldest date first, then title, cap 100 (the admin then picks up to 10).

```json
[
  {
    "id": "a1111111-0000-4000-8000-000000000001",
    "title": "Best of the Best 2026",
    "event_date": "2026-12-12",
    "start_time": "21:00",
    "end_time": "02:00",
    "venue": "Club Caribbean",
    "city": "Detroit",
    "venue_id": "3b2c8c1e-1111-4b77-9a01-aaaaaaaaaaa1",
    "flyer_url": "https://pub-….r2.dev/legacy/storage/flyers/best.jpg",
    "status": "published",
    "entertainers": [{ "id": "9cc3d1e4-3333-4b77-9a01-ccccccccccc3", "name": "DJ Pressure" }],
    "promoters": [{ "id": "7aa1c0d2-2222-4b77-9a01-bbbbbbbbbbb2", "name": "High Energy Sound" }]
  }
]
```

### 7.3 `social_create_set(p_name text, p_event_ids uuid[], p_filter jsonb default '{}', p_include_hashtags boolean default false)`

Creates a `kind = 'manual'` draft, items in the given order, and a generated caption. `p_event_ids` must be 1–10 unique shareable events.

```json
{ "id": "s1111111-0000-4000-8000-0000000000aa" }
```

Then the client loads the full set with `social_get_set`.

### 7.4 `social_update_set(p_id uuid, p_name text default null, p_caption text default null, p_include_hashtags boolean default null, p_event_ids uuid[] default null, p_filter jsonb default null, p_caption_auto boolean default false)`

Null arguments are left unchanged. A non-empty `p_caption` is stored as a hand-edited override and sets `caption_edited = true`. `p_caption_auto = true` (or an empty `p_caption`) clears the override (`caption` null, `caption_edited = false`). Passing `p_event_ids` replaces members (1–10, shareable). A set in `posting` or `posted` cannot be edited (`conflict`). Saving re-hashes and clears `needs_review`.

Returns the same object as `social_get_set`.

### 7.5 `social_reorder_set(p_id uuid, p_event_ids uuid[])`

`p_event_ids` must be exactly the current members in the new order. Updates `sort_order` and `content_hash`.

- If `caption_edited` is **false** (the default): `caption` stays null (`caption_is_auto: true`). The auto caption always follows the new order — it is built at post time and by `POST /api/social/caption`. After reorder, the UI should refresh the caption box with `POST /api/social/caption { event_ids: <new order>, include_hashtags }` (or `buildCaption` from `src/lib/socialCaption.js`).
- If `caption_edited` is **true**: the hand-typed `caption` is left alone.

Returns `social_get_set` (includes `caption_edited` and `caption_is_auto`).

### 7.6 `social_get_set(p_id uuid)` / `social_list_sets(p_kind text default null, p_limit int default 20, p_offset int default 0)`

`social_get_set` response:

```json
{
  "id": "s1111111-0000-4000-8000-0000000000aa",
  "kind": "manual",
  "name": "This weekend",
  "status": "draft",
  "filter": {
    "venue_ids": [],
    "promoter_ids": [],
    "dj_ids": [],
    "date_from": "2026-12-11",
    "date_to": "2026-12-13"
  },
  "caption": "Best of the Best 2026\nSat, Dec 12 at 9 PM – 2 AM\nClub Caribbean, Detroit\nWith DJ Pressure\nhttps://highenergygrok.vercel.app/e/a1111111-0000-4000-8000-000000000001",
  "caption_is_auto": true,
  "caption_edited": false,
  "include_hashtags": false,
  "platforms": [],
  "scheduled_for": null,
  "weekend_start": null,
  "weekend_end": null,
  "content_hash": "9f3c…",
  "needs_review": false,
  "approved_at": null,
  "item_count": 1,
  "created_at": "2026-12-05T21:00:00-05:00",
  "updated_at": "2026-12-05T21:00:00-05:00",
  "items": [
    {
      "event_id": "a1111111-0000-4000-8000-000000000001",
      "sort_order": 1,
      "event": { "id": "a1111111-0000-4000-8000-000000000001", "title": "Best of the Best 2026", "event_date": "2026-12-12", "start_time": "21:00", "end_time": "02:00", "venue": "Club Caribbean", "city": "Detroit", "flyer_url": "https://pub-….r2.dev/legacy/storage/flyers/best.jpg", "status": "published", "entertainers": [{ "id": "9cc3d1e4-3333-4b77-9a01-ccccccccccc3", "name": "DJ Pressure" }], "promoters": [] }
    }
  ],
  "posts": []
}
```

`social_list_sets` returns `{ "total": 3, "sets": [ /* same objects, items and posts omitted */ ] }`, newest first. `p_kind` is `manual`, `roundup`, or null for both.

### 7.7 ~~`social_build_caption`~~ (removed)

Replaced by `POST /api/social/caption` (section 0, item 1).

### 7.8 `social_schedule(p_id uuid, p_platforms text[], p_scheduled_for timestamptz)`

Creates one `social_posts` row per platform (`status = scheduled`), sets the set to `scheduled`, stores `platforms` and `scheduled_for`. Roundups must already be approved (`not_ready` otherwise). `p_scheduled_for` must be in the future. Idempotency keys use the scheduled minute.

```json
{
  "set": { "id": "s1111111-0000-4000-8000-0000000000aa", "status": "scheduled", "scheduled_for": "2026-12-08T16:00:00-05:00", "platforms": ["facebook", "instagram"] },
  "posts": [
    { "id": "p1111111-0000-4000-8000-0000000000fb", "platform": "facebook", "kind": "album", "status": "scheduled", "scheduled_for": "2026-12-08T16:00:00-05:00", "idempotency_key": "s1111111-0000-4000-8000-0000000000aa:facebook:album:2026-12-08T21:00" },
    { "id": "p1111111-0000-4000-8000-0000000000ig", "platform": "instagram", "kind": "carousel", "status": "scheduled", "scheduled_for": "2026-12-08T16:00:00-05:00", "idempotency_key": "s1111111-0000-4000-8000-0000000000aa:instagram:carousel:2026-12-08T21:00" }
  ]
}
```

A one-event set uses `kind: "photo"` on both platforms.

### 7.9 `social_cancel_schedule(p_id uuid)`

Cancels every `scheduled` post on the set and sets the set to `cancelled`. Already `posting` or `posted` rows are left alone (`conflict` if every post already started).

```json
{ "id": "s1111111-0000-4000-8000-0000000000aa", "status": "cancelled" }
```

### 7.10 `social_roundup_get()`

Returns the nearest roundup whose Sunday (`weekend_start + 3`) is today or later. `null` if the Tuesday tick has not created it yet.

Same shape as `social_get_set`, including `"weekend_start": "2026-12-10"` (the Thursday) and `"weekend_end": "2026-12-13"` (Sunday).

### 7.11 `social_roundup_approve(p_id uuid, p_platforms text[], p_when text)`

`p_when` is `"now"` or an ISO-8601 timestamp with offset. Marks the roundup approved, clears `needs_review` after a hash check (fails with `needs_review` if the hash drifted — the admin reloads, edits, and approves again).

- `"now"`: does **not** talk to Graph. It inserts `social_posts` with `scheduled_for = now()` and `status = scheduled`, and returns them. The client then calls `POST /api/social/post` with `{ "set_id" }` (or the next tick will pick them up within 15 minutes).
- A timestamp: same as `social_schedule`.

```json
{
  "set": { "id": "r1111111-0000-4000-8000-0000000000bb", "kind": "roundup", "status": "scheduled", "approved_at": "2026-12-08T09:10:00-05:00", "platforms": ["instagram"] },
  "posts": [
    { "id": "p2222222-0000-4000-8000-0000000000ig", "platform": "instagram", "kind": "carousel", "status": "scheduled", "scheduled_for": "2026-12-08T09:10:00-05:00" }
  ]
}
```

### 7.12 Internal (service role / tick only)

`social_roundup_ensure()` — if today is Tuesday, 09:00 or later, America/Detroit (or a Wednesday catch-up, or Thursday before the first Thursday event starts), and no row exists for this coming Thursday, insert a `kind = 'roundup'` draft named `"This weekend, {Mon D}"` using that Thursday, members = all shareable events from that Thursday through Sunday, ordered by day, start time, title, and an in-app `notifications` row for each `app_admins` user (`kind = 'social_roundup'`, title `"This weekend is ready to review"`). Idempotent. Never builds Friday or later. Returns `{ roundup, id?, weekend_start, weekend_end }`. **Coming weekend** = the Thu–Sun that follows that Tuesday (Tuesday 8 Dec → Thu 10–Sun 13 Dec). Hidden, cancelled, postponed, discontinued, removed, and flyer-less events are excluded.

`social_posts_claim_due(p_limit int default 5)` — `SELECT … FOR UPDATE SKIP LOCKED` on `status = 'scheduled' AND scheduled_for <= now()`, set `status = 'posting'`, `claimed_at = now()`, increment `attempt`, return the rows. This is the only way a post enters `posting`.

`social_post_finish(p_id uuid, p_ok boolean, p_external_id text, p_permalink text, p_error text)` — marks `posted` or `failed`, stamps `posted_at`, and rolls the parent set to `posted` (every platform row posted), `failed` (any failed and none still scheduled/posting), or leaves `posting` if siblings are still in flight.

---

## 8. Vercel endpoints

Base: `/api/social/…`. JSON in and out. Browser calls send the Supabase access token. Cron sends `CRON_SECRET`.

### 8.1 `GET /api/social/meta-status`

Checks env vars and, when a token is present, calls Graph (no write):

- `GET /{META_PAGE_ID}?fields=id,name,instagram_business_account` with the system-user token
- `GET /{META_IG_BUSINESS_ID}?fields=id,username` when the IG id is set

```json
{
  "configured": true,
  "graph_version": "v24.0",
  "page": { "id": "1234567890", "name": "High Energy Sound", "connected": true },
  "instagram": { "id": "1789…", "username": "highenergysound", "connected": true },
  "token": { "present": true, "valid": true }
}
```

`configured` is false when any of `META_APP_ID`, `META_APP_SECRET`, `META_PAGE_ID`, `META_IG_BUSINESS_ID`, `META_SYSTEM_USER_TOKEN` is missing. `graph_version` is `META_GRAPH_VERSION` or `v24.0`. `token.valid` is false on a Graph auth error (`meta_invalid`). The token value is never returned. HTTP 200 even when not configured (the UI needs to show a setup state); `503` only if Graph is reachable but the function itself errors.

### 8.1a GET /api/social/instagram-discovery?username=<name>&limit=12

Admin session, or Authorization: Bearer <IG_DISCOVERY_SECRET>. If IG_DISCOVERY_SECRET is unset, only admins can call it.
username is 1-30 letters, numbers, periods or underscores, without @. limit is 1-25 (default 12).
Uses an enabled Instagram posting target and its saved Facebook user access token to make one read-only Business Discovery request for a public business or creator account.
Requires instagram_basic, instagram_manage_insights and pages_read_engagement. Older connections return 503 reconnect_for_discovery
and an admin message to reconnect; their existing posting continues to use the Page token.
GET /api/social/instagram-discovery-status is admin-only and returns each Instagram connection's lookup readiness and granted permissions, never tokens.
Returns { ok, account: { id, username, name, followers_count, media_count, media[] }, usage }, or an error with meta: { code, subcode, message }.
Each media item can include children[]. Videos may omit media_url; use thumbnail_url then. Responses are Cache-Control: no-store.

### 8.2 `POST /api/social/preview`

```json
{ "event_ids": ["a1111111-0000-4000-8000-000000000001"], "sizes": ["feed", "story"] }
```

`sizes` defaults to `["feed","story"]`. Up to 10 ids. Composes missing R2 objects, returns:

```json
{
  "slides": [
    {
      "event_id": "a1111111-0000-4000-8000-000000000001",
      "feed": { "url": "https://pub-….r2.dev/social/slides/a1111111-0000-4000-8000-000000000001/ab12cd-feed.jpg", "width": 1080, "height": 1350 },
      "story": { "url": "https://pub-….r2.dev/social/slides/a1111111-0000-4000-8000-000000000001/ab12cd-story.jpg", "width": 1080, "height": 1920 }
    }
  ]
}
```

Also available one at a time for lazy UI: `GET /api/social/slide?event_id=<uuid>&size=feed|story` returns the same JPEG (`content-type: image/jpeg`, long cache) or `302` to the R2 public URL.

### 8.3 `POST /api/social/post`

Post now. Body:

```json
{ "set_id": "s1111111-0000-4000-8000-0000000000aa", "platforms": ["facebook", "instagram"] }
```

`platforms` may be omitted when the set already has them (after approve or schedule). Manual drafts may post without a prior approve. Roundups need `approved_at` (`not_ready` otherwise). Rechecks `content_hash` (`needs_review` if it drifted).

Flow:

1. Require admin. Load the set and items (1–10, each shareable and with a flyer).
2. For each platform, insert a `social_posts` row with `idempotency_key = {set_id}:{platform}:{kind}:now`. If that key already exists and the row is `posted` or `posting`, return `conflict` with the existing row — **never post twice**.
3. Claim those rows (`posting`, row lock). Set the set to `posting`.
4. Compose feed slides to R2 if missing.
5. Call Graph (section 9).
6. `social_post_finish` for each platform.
7. Return the set plus post rows.

```json
{
  "set": { "id": "s1111111-0000-4000-8000-0000000000aa", "status": "posted", "platforms": ["facebook", "instagram"] },
  "posts": [
    { "id": "p1111111-0000-4000-8000-0000000000fb", "platform": "facebook", "kind": "album", "status": "posted", "external_id": "1234567890_987", "permalink": "https://www.facebook.com/1234567890/posts/987" },
    { "id": "p1111111-0000-4000-8000-0000000000ig", "platform": "instagram", "kind": "carousel", "status": "posted", "external_id": "1798…", "permalink": "https://www.instagram.com/p/AbCdEf/" }
  ]
}
```

A partial failure (Facebook posted, Instagram failed) returns HTTP 200 with per-row `status` and `error`; the set is `failed` until a retry of the failed platform succeeds (retry uses a new key `…:now-{attempt}` only for `failed` rows, never for `posted`).

### 8.4 `GET /api/social/status?set_id=` or `?post_id=`

Returns the current `social_posts` rows for that set or one post (from the database). Does not need to re-query Graph; permalink and external id are stored at publish time.

```json
{
  "set_id": "s1111111-0000-4000-8000-0000000000aa",
  "set_status": "posting",
  "posts": [
    { "id": "p…fb", "platform": "facebook", "status": "posted", "permalink": "https://www.facebook.com/1234567890/posts/987" },
    { "id": "p…ig", "platform": "instagram", "status": "posting", "permalink": null }
  ]
}
```

The UI can poll this while a post-now request is in flight if the function is split later; in this version `POST /api/social/post` waits until Graph finishes (function `maxDuration` 60s).

### 8.5 `GET /api/social/tick`

Cron only. Every 15 minutes (`vercel.json`: `{ "path": "/api/social/tick", "schedule": "*/15 * * * *" }`).

1. Call `social_roundup_ensure()`. On Tuesday before 09:00 Detroit it no-ops; after that it creates the draft at most once.
2. Call `social_posts_claim_due(5)`, compose slides, publish each claimed row, then `social_post_finish`.
3. Respond `{ "roundup": "created" | "exists" | "skipped", "claimed": 2, "posted": 1, "failed": 1 }`.

---

## 9. Graph call sequence

Env, server only: `META_APP_ID`, `META_APP_SECRET`, `META_PAGE_ID`, `META_IG_BUSINESS_ID`, `META_SYSTEM_USER_TOKEN`, `META_GRAPH_VERSION` (default `v24.0`). Host: `https://graph.facebook.com/{version}`.

Taken from the original `server/social-poster.ts`, with these fixes: poll `status_code` instead of a fixed sleep; stable R2 URLs; no tokens in the database; idempotency and a row lock; captions from flyer fields only.

**Facebook Page album** (1–10 photos):

1. For each slide, `POST /{META_PAGE_ID}/photos` with `{ url, published: false, access_token }`. Collect ids.
2. `POST /{META_PAGE_ID}/feed` with `{ message: caption, attached_media: [{ media_fbid }, …], access_token }`.
3. Permalink: `https://www.facebook.com/{page_id}/posts/{post_id_suffix}` (from the returned `{pageid}_{postid}`).

**Instagram, one image:**

1. `POST /{META_IG_BUSINESS_ID}/media` with `{ image_url, caption, access_token }`. Read `id`.
2. Poll `GET /{container_id}?fields=status_code` until `FINISHED` (cap ~2 minutes, backoff). `ERROR` fails the post.
3. `POST /{META_IG_BUSINESS_ID}/media_publish` with `{ creation_id, access_token }`.
4. `GET /{published_id}?fields=permalink`.

**Instagram, 2–10 images (carousel):**

1. For each slide, `POST /{META_IG_BUSINESS_ID}/media` with `{ image_url, is_carousel_item: true, access_token }`, then poll each child to `FINISHED`. If any child fails, the post fails (changed from the original's fall-back; section 0 item 6).
2. `POST /{META_IG_BUSINESS_ID}/media` with `{ media_type: "CAROUSEL", children: "id,id,…", caption, access_token }`.
3. Poll the carousel container to `FINISHED`, then `media_publish`, then fetch `permalink`.
4. Hashtag first-comment from the original is **not** used unless `include_hashtags` is on *and* the hashtags were left out of the caption; default is off, so no comment is posted.

Before Instagram publish, `GET /{META_IG_BUSINESS_ID}/content_publishing_limit`. If the remaining quota is 0, return `meta_rate_limited` and leave the row `scheduled` (or `failed` on a post-now with a clear error). Default to a 10-item carousel even if some Meta pages say 20.

---

## 10. UI call order (for the High Energy UI bot)

Admin screen, suggested flow:

1. `GET /api/social/meta-status` — show Connected / Not set up (link to `docs/admin-social/META_SETUP.md` steps).
2. `social_filter_options({})`, then again whenever the filter changes.
3. `social_search_events(filter)` — checkbox grid of flyers.
4. Admin ticks and drags up to 10. `POST /api/social/caption { event_ids, include_hashtags }` (or `buildCaption` from `src/lib/socialCaption.js`) fills the caption box (editable; saving a non-empty caption makes it an override).
5. `POST /api/social/preview { event_ids, sizes: ["feed","story"] }` — swipeable preview, feed and story toggles.
6. `social_create_set` / `social_update_set` / `social_reorder_set` as they edit.
7. Post now: `POST /api/social/post`. Schedule: `social_schedule`. Cancel: `social_cancel_schedule`. Poll `GET /api/social/status` if the UI stays open.
8. Weekend tab: `social_roundup_get` on load. If `needs_review`, show a banner and require a fresh look at the order. Approve with platforms + now or a time, then (for now) `POST /api/social/post` if they chose now.

Caption links use `PUBLIC_SITE_ORIGIN` (server env; default `https://highenergygrok.vercel.app`) + `/e/{id}`. Set it when the custom domain goes live.

---

## 11. Out of scope for this version

- Promoter self-serve, share kits for listed people, tracked links, a public promoter page, `.ics` feeds, hashtags on by default, Instagram Story *publishing*, Reels, posting to anyone's own Page, AI captions.
