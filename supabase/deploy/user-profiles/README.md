# User profiles, phase 1: the database change

**Not applied to production.** Applying it needs the owner's OK in their own words.

| File | What it is |
| --- | --- |
| `user_profiles.sql` | The migration. It's byte-identical to `supabase/migrations/20270109000000_user_profiles.sql` and idempotent, so running it twice is safe. |
| `user_profiles_undo.sql` | Puts everything back: the original function bodies and grants, then drops the new tables, columns and functions. It's idempotent too. |
| `check_user_profiles.sql` | A read-only check. It prints `CHECK|f|f|f|f|f|f|f|f` before the change and `ok|t|t|t|t|t|t|t|t` after. |

Tested on a throwaway Postgres 17 with `supabase/tests/run_user_profiles.sh`. The run applies the change twice, runs the behaviour tests (`user_profiles_test.sql`), asserts the grants, runs the undo twice, checks the result and applies the change again. It ends with `USER PROFILES ALL OK`.

## What running `user_profiles.sql` on production does

1. **Creates `public.genre_options`** and seeds it with afrobeats, amapiano, dancehall, soca and reggae. RLS is on, and anon and signed-in users get SELECT on active rows only.
2. **Creates `public.profiles`**, one row per account, created on first save. It holds the display name (up to 40 characters), the picture URL and its review status, city, region and country, genres, intent, the time 18+ was confirmed, and onboarding progress. RLS is on, and every privilege is revoked from anon and authenticated, so only the functions below can read or write it. It starts empty.
3. **Adds 'dj' to the role checks** on `user_roles` and `role_requests`, so both now accept promoter, venue and dj. It also adds `role_requests.person_id` (the page being claimed, set to null if that page is deleted) and `role_requests.new_name` (2 to 60 characters). Existing rows don't change.
4. **Adds `people.handle`**: lowercase letters, digits and dashes, unique, readable by everyone. A one-time fill gives all 462 people a handle from their name, using the same slug rule as the /dj pages. A read-only dry run on production on Dec 15 found 462 distinct, valid slugs, with no collisions and none empty.
5. **Adds `content_flags.subject`**: 'event' (the default, which every existing row gets), 'avatar' or 'bio'.
6. **Creates new functions**:
   - `he_slugify`, `he_free_handle`, `he_user_contact`, `he_user_display_name`, `he_user_avatar` and `he_profile_json`. These are internal and can't be called from the browser.
   - `my_profile`, `save_my_profile`, `dj_page_search` and `request_dj_role`, which signed-in users can call.
   - `profile_set_avatar`, for the service role only, called by `/api/rsvp/profile-avatar` after the content check.
   - `profile_cards_for`, for admins or the service role, or for your own row.
7. **Replaces existing functions**. The old bodies are saved in the undo file.
   - `he_role_request_json` adds person_id and new_name.
   - `admin_review_role_request`: approving a DJ links the claimed page (or creates a new one) and adds a page manager in the same transaction. It refuses with page_taken if another account already holds that page.
   - `admin_set_user_role` accepts 'dj'.
   - `admin_review_flag` handles avatar flags. Keep shows the picture. Remove clears it (initials show instead), counts as a strike and notifies the user.
   - `admin_find_users`, `admin_search_users`, `admin_list_events` and `admin_list_pending_events` show the profile name and the best contact: email, then a phone user's saved contact email, then the phone number. No account shows as Unknown any more.
   - `admin_list_role_requests` and `admin_list_flags` are dropped and recreated because their return columns change. They gain the avatar, the claimed page with its event count and whether it's taken, new_name and subject. The grants are restored to authenticated and service_role.
8. **What doesn't change**:
   - `he_can_create` still checks only promoter and venue, so DJ never grants posting.
   - No edge function changes and no RLS change on existing tables.
   - No data is deleted, and no existing rows change apart from the new handle and subject values.

## Apply, check, undo (owner's OK first)

```
-- SQL editor, project amcigukirevotwxzjlxq
\i check_user_profiles.sql      -- expect CHECK|f|f|f|f|f|f|f|f
\i user_profiles.sql
\i check_user_profiles.sql      -- expect ok|t|t|t|t|t|t|t|t
-- to undo: user_profiles_undo.sql. This deletes the profiles, DJ roles, DJ requests and avatar flags made since.
```

The app is safe either way. Until this runs, every profile call answers "not deployed" and the site behaves as it did before.
