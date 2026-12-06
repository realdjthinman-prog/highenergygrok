# Role-gated create, access requests, badges, follows: backend contract

Branch `feat/role-gated-create`. Migrations:

- `supabase/migrations/20261217000000_role_gated_create.sql`. Undo: `supabase/deploy/roles-badges/role_gated_create_undo.sql`.
- `supabase/migrations/20261218000000_user_follows.sql`. Undo: `supabase/deploy/roles-badges/user_follows_undo.sql`.

Read-only check: `supabase/deploy/roles-badges/check_role_gated_create.sql`. It should return `ok | t | t | t | t`.

## Rules (the user's decisions, 2026-12-06)

1. Only **admins** (`app_admins`) and users with an approved **promoter** or **venue** role can **create** events.
2. A user asks for a role in the app with the role, their IG handle and a note. An admin approves or denies it.
   **There is no self-grant path.** Clients can't write `user_roles` or `role_requests` at all. Only the RPCs below write them,
   and approving or granting needs an admin.
3. **Badges** are separate from roles. Users add them themselves, they're cosmetic, they unlock nothing, and they need no approval.
4. Existing events, their owners, and editing, removing, restoring and media on one's own events are **unchanged**. Only creation is gated.
5. **Promoter and venue roles show publicly** as a verified mark (returned next to badges). Follows stay private; there are no follower counts.
6. **No backfill.** Existing posters must request access like everyone else. They keep and can edit their events, but they cannot create new ones until an admin approves them.

## Where the gate is enforced

| Layer | What happens to a signed-in user without access |
|---|---|
| `public.events` BEFORE INSERT trigger `he_events_require_creator` | Raises `42501` with `details = 'he_cannot_create'`. This covers `publish_event` (and `_gated` / `_core`), the new-event branch of `submit_flyer`, and any future insert path. The SQL editor (no JWT) and `service_role` are not affected. |
| Storage policy `he_flyers_insert` (bucket `flyers`) | Requires your own `u/<uid>/` folder **and** `he_can_create()`. Otherwise the upload fails RLS. |
| Edge function `analyse-flyer` | `401 {code:"sign_in"}` / `403 {code:"he_cannot_create"}` / `503 {code:"gate_unavailable"}` before any Grok call. Exception: the body carries `event_id` of an event the caller can manage (re-reading an owner's flyer). |
| `POST /api/media-upload` (R2 presign) | `403 {code:"he_cannot_create"}`, or `502 {code:"gate_unavailable"}` when the check fails (fails closed). |

`submit_flyer`'s attach paths (`ask`, `duplicate`, `pending`, `added_promo`, `replace_*`) still answer, but a user without access can't upload a file to post with.

Errors reach supabase-js as `error.code` (SQLSTATE), `error.message` (readable text) and `error.details` (stable code). **Match on `error.details`.**

## Tables

| Table | Columns | Who reads | Who writes |
|---|---|---|---|
| `user_roles` | `user_id`, `role` (`promoter`\|`venue`), `granted_by`, `granted_at`, `source_request_id`. PK `(user_id, role)` | own rows; admins all. **Anon cannot read this table.** The public verified mark is the role names only, through `badges_for_user` / `badges_for_users`. | **nobody directly** (admin RPCs only) |
| `role_requests` | `id`, `user_id`, `role`, `ig_handle` (`^[a-z0-9._]{1,30}$`), `note` (≤500), `status` (`pending`\|`approved`\|`denied`\|`cancelled`), `created_at`, `reviewed_by`, `reviewed_at`, `review_note` (≤500). One `pending` per user+role (unique index) | own rows; admins all | **nobody directly** (RPCs only) |
| `user_badges` | `id`, `user_id` (default `auth.uid()`), `label`, `kind` (`standard`\|`custom`), `sort`, `created_at`. Unique `(user_id, lower(label))` | **everyone** (anon too) | own rows (insert, update, delete). A trigger checks every write. |
| `badge_blocklist` | `term`, `whole_word` | nobody (admins edit it in the SQL editor) | SQL editor |
| `user_follows` | `id`, `user_id` (default `auth.uid()`), `kind` (`entertainer`\|`venue`\|`promoter`), `target_key` (`normalizeName()` output, `^[a-z0-9]{1,120}$`), `target_name` (1–200), `target_id` (optional people/venues id), `created_at`. Unique `(user_id, kind, target_key)` | own rows only (no anon) | own rows. `target_name` / `target_id` can be updated; the key is fixed. Max 2000 per user. |

## RPCs (all `SECURITY DEFINER`, fixed `search_path`)

### Access (signed-in users)

| RPC | Returns |
|---|---|
| `he_can_create(p_uid uuid default auth.uid())` → `boolean` | Admin, or holds promoter/venue. For another user's id it returns `false` unless the session is an admin. |
| `he_may_analyse(p_event_id uuid default null)` → `boolean` | `he_can_create()`, or `he_can_manage(p_event_id)`. Used by analyse-flyer. |
| `my_access()` → `jsonb` | `{can_create, is_admin, roles: ["promoter"], pending_request: Req\|null, pending_requests: [Req], latest_request: Req\|null}` |
| `request_role(p_role text, p_ig_handle text, p_note text default null)` → `Req` | Accepts `@Name`, `name` or an instagram.com URL and stores the lowercase handle. Admins get an in-app notification. |
| `cancel_role_request(p_request_id uuid)` → `Req` | Withdraws your own pending request. |

`Req` = `{id, role, ig_handle, note, status, created_at, reviewed_at, review_note}`

### Admin (`he_require_admin()`: `app_admins`, the SQL editor or service_role; anyone else gets `42501 'Admins only'`)

| RPC | Returns |
|---|---|
| `admin_list_role_requests(p_status text default 'pending', p_limit int default 100, p_offset int default 0)` → table | `id, user_id, email, name, role, ig_handle, note, status, created_at, reviewed_by, reviewer_email, reviewed_at, review_note, current_roles text[], events_posted int, earlier_requests int`. `p_status`: `pending`\|`approved`\|`denied`\|`cancelled`\|`all`. Pending comes oldest first, the rest newest first. Limit max 500. `name` comes from `people.auth_user_id`. |
| `admin_review_role_request(p_request_id uuid, p_decision text, p_review_note text default null)` → `{request: Req, user_id, granted: bool, roles: [..]}` | `approved` grants the role **in the same transaction**: if the grant fails, the request stays pending. `denied` grants nothing and leaves existing roles alone. Only pending requests can be reviewed. Audited in `admin_audit_log` (`role_request_approved`/`_denied`), and the requester is notified. |
| `admin_set_user_role(p_user_id uuid, p_role text, p_grant boolean default true, p_reason text default null)` → `{user_id, role, granted, changed, roles}` | Grant or revoke directly. A grant also closes that user's pending request for the role as approved. A revoke only stops new posts. Audited (`grant_role`/`revoke_role`). |

### Badges

| RPC | Returns |
|---|---|
| `my_badges()` → table `id, label, kind, sort` | The caller's badges, in order. |
| `set_my_badges(p_badges jsonb)` → same as `my_badges()` | **Replaces all** of the caller's badges in the given order. Items are `{label, kind?}` or plain strings. A standard name in any case (`"dj"`) becomes the standard badge (`"DJ"`). Repeats (any case) are dropped silently. `[]` clears. All or nothing: on error the old badges stay. |
| `badges_for_user(p_user_id uuid)` → `jsonb` | anon + authenticated. See shape below. |
| `badges_for_users(p_user_ids uuid[])` → table `user_id, badges jsonb, roles text[]` | anon + authenticated. One row per distinct requested id, even when both arrays are empty. Up to 500 ids per call. Nulls and repeats are ignored. Ordered by `user_id`. Use this when you already have user ids (a profile page). **Event cards should use `public_roles_for_people`**, because lineup rows are person ids and `people.auth_user_id` is not public. |
| `he_badge_standard()` → `text[]` | `DJ, Artist, MC, Singer, Poet, Dancer, Photographer, Host` (for the picker). |

**Breaking change after `b24c8fb`:** these two RPCs no longer return a flat table of badge rows. The UI building against `b24c8fb` must switch to the shape below (same function names and arguments).

`badges_for_user` always returns an object (never null), including when the user has nothing:

```json
{
  "badges": [
    { "label": "Host", "kind": "standard", "sort": 0 },
    { "label": "Sound Engineer", "kind": "custom", "sort": 1 }
  ],
  "roles": ["promoter"]
}
```

`roles` is `[]` when the user has no approved promoter/venue role, and `["promoter"]`, `["venue"]` or `["promoter","venue"]` (alphabetical) when they do. It is **only those names**. It never includes admin, request status, `granted_by`, dates, notes, IG handles or emails. A revoked role disappears immediately (the `user_roles` row is deleted). A user who is an admin but holds no promoter/venue role has `roles: []`.

`badges_for_users` returns one row per distinct requested id:

```json
{ "user_id": "…", "badges": [ { "label": "Host", "kind": "standard", "sort": 0 } ], "roles": ["venue"] }
```

`badges` is `[]` and `roles` is `{}` (empty `text[]`) when that user has none. supabase-js gives you an array of those rows.

`public_roles_for_people(p_person_ids uuid[])` → table `person_id uuid, roles text[], badges jsonb` (anon + authenticated). **This is the call for event cards.** Send every `person_id` on the page (from `event_people`) in one request, up to 500 distinct ids. Nulls and repeats are ignored. Unknown or deleted ids are omitted (unlike `badges_for_users`, which emits an empty row for any uuid). Rows are ordered by `person_id`.

```json
{ "person_id": "…", "roles": ["promoter", "venue"], "badges": [ { "label": "MC", "kind": "standard", "sort": 0 } ] }
```

`roles` and `badges` follow the same rules as `badges_for_users`, looked up through `people.auth_user_id`. That column is never returned, nor is anything else private (`granted_by`, emails, request data, notes). A person with no linked account, or a linked account with no role or badges, gets `roles: {}` and `badges: []`. `people.roles` (flyer types such as entertainer/promoter) is **not** a verified mark and is ignored.

`badges` is included in the same row (cheap, same helpers as `badges_for_users`) so a card can show both the verified mark and cosmetic badges without a second call.

People merges: `public.people` has no `merged_into`, `canonical_id` or `removed_at`. A merge is recorded on the keeper as `aliases` (names) and `legacy_user_ids` (old app user ids); `event_people` is expected to point at the keeper. A requested id is resolved as itself. Two people rows that share an `auth_user_id` both return that account's roles. A person id that no longer exists (deleted after a merge) is omitted.

`my_badges` / `set_my_badges` are unchanged (the caller's badges only; no roles).

Badge rules, enforced by a trigger on every write including direct table writes:

- Trimmed, with whitespace collapsed. Not empty.
- Custom badges are ≤24 characters and use letters, digits, spaces and `& ' . + # / ! -`, starting with a letter or digit.
- At most **10** per user.
- Reserved words are refused (`admin, administrator, moderator, staff, official, verified, promoter, venue, owner, support, highenergy`), so a cosmetic badge can't look like an approved role or staff.
- The blocklist (`badge_blocklist`) is checked after mapping 0/1/3/4/5/@/$ to letters:
  - substring terms are matched with spaces removed (catches "F U C K" and "Sh1t");
  - whole-word terms catch "Bad Ass" but not "Bass Player" or "Classic Soul".
- `kind: "standard"` with a name not on the list is refused.

## Error codes (`error.details`)

| details | SQLSTATE | From |
|---|---|---|
| `he_cannot_create` | 42501 | Event insert by a signed-in user without access (submit_flyer / publish_event) |
| `sign_in` | 42501 | `my_access`, `request_role`, `cancel_role_request`, `set_my_badges` with no user |
| (message `Admins only`) | 42501 | Admin RPCs called by a non-admin |
| `bad_role` | 22023 | Role not promoter/venue |
| `bad_ig_handle` | 22023 | Missing or invalid IG handle |
| `note_too_long` | 22023 | Note or review note over 500 characters |
| `already_has_role` | 22023 | `request_role` for a role you hold |
| `request_pending` | 22023 | A pending request for that role already exists |
| `not_pending` | 22023 | Reviewing or cancelling a request that isn't pending (or isn't yours) |
| `not_found` | 22023 | Unknown request or user |
| `bad_decision` / `bad_status` | 22023 | Review decision / list filter |
| `badge_empty` / `badge_too_long` / `badge_bad_chars` / `badge_reserved` / `badge_blocked` / `badge_not_standard` / `badge_limit` / `bad_badges` | 22023 | Badges |
| `follow_immutable` / `follow_limit` | 22023 | Follows. Plus `23505` for a duplicate follow and `23514` for a bad kind or key. |

The edge function and API JSON errors use the same codes in `code` (`sign_in`, `he_cannot_create`, `gate_unavailable`).

## Follows (`user_follows`): matches ui/calendars @ 5a8fa94

The `ui/calendars` branch had no SQL for follows, only the note in `src/lib/followsMore.js`. The table is built from what that code compares:

- `follow.js` keeps `{key, name, id?}`, with `key = normalizeName(name)`.
- `calendarData.suggestions()` checks `follows.djs` / `venues` / `promoters` as Sets of `normalizeName` keys.

To build the Sets, run `select kind, target_key from user_follows`, group by `kind`, and map `entertainer` to `djs`. Use `upsert ... onConflict: 'user_id,kind,target_key'` (with `ignoreDuplicates`) to follow, and delete by `(kind, target_key)` to unfollow. Never send `user_id`: it defaults to `auth.uid()`, and RLS refuses any other value. Follows are private: there's no anon read and **no follower-count RPC**.

## Deploy / paste order (live)

**Merge order:** these come after `20261214000000_memorial_groups`, `20261215000000_admin_social_posting` and `20261216000000_multi_date_range` (all already on main). They don't depend on those three. They do need `20261209000000_auth_ownership` and `20261213000000_admin_event_tools`, which are live.

1. Paste `supabase/migrations/20261217000000_role_gated_create.sql` in the SQL editor and run it.
   **From this moment, signed-in users without a role can't post.** Existing posters must request access like everyone else
   (no backfill). They keep and can still edit their events; they cannot create new ones until an admin approves them.
2. Paste `supabase/migrations/20261218000000_user_follows.sql` and run it. It's independent and can go before or after step 1.
3. Run `supabase/deploy/roles-badges/check_role_gated_create.sql`. It should return `ok | t | t | t | t`.
4. Edge function: paste `supabase/deploy/analyse-flyer.single-file.ts` into `analyse-flyer` and deploy. It needs step 1 first: before that, `he_may_analyse` is missing and every read fails closed with 503. `SUPABASE_URL` and `SUPABASE_ANON_KEY` are set by Supabase. Emergency off switch: secret `ANALYSE_GATE=off`.
5. Deploy the web app (Vercel). This covers `/api/media-upload` and OwnerMedia's re-read sending `event_id`. It needs step 1 first: before that, R2 uploads get 502.

**Re-run caution:** re-running `20261209000000_auth_ownership.sql` (or a release bundle that contains it) recreates the open `he_flyers_insert` policy. Re-run `20261217000000` afterwards. The check in step 3 catches this.

Undo: `user_follows_undo.sql` and `role_gated_create_undo.sql` restore the open create path and the plain upload policy. They **drop** the roles, requests and badges, so export them first.

## Tests

- `PGHOST=/tmp PGPORT=54361 PGUSER=postgres supabase/tests/run_role_gated_create.sh` runs on the live-like schema and covers:
  - the gate in `submit_flyer` / `publish_event`, plus the SQL editor and service_role still importing;
  - storage;
  - no self-grant (direct writes, admin RPCs, reviewing your own request);
  - an atomic approve that rolls back on a failed grant;
  - deny, revoke and direct grant;
  - an owner without a role still editing, removing and restoring;
  - `he_may_analyse`;
  - badge cleaning, the limit, length, characters, reserved words and profanity (no false positives on bass/classic/therapist/cocktail/grape);
  - public and batch reads of badges **and** verified roles (revoked roles disappear, admin is not public, nothing private leaks, clients still cannot write roles);
  - `public_roles_for_people` (person-keyed; unlinked people; shared-account rows; 500-id cap; no user id leak; revocation);
  - follows RLS;
  - grants;
  - undo then redo.
- `cd supabase/functions && deno test --allow-all`: analyse-flyer gate (401/403/503/200, `event_id`, off switch).
- `npm test` (`api/media-upload.test.mjs`: 403 / 502 / caller token) and `npm run build`.
