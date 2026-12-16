# User profiles, phase 2: the database change

**Not applied to production.** Applying it needs the owner's OK in their own words.

| File | What it is |
| --- | --- |
| `user_profiles_phase2.sql` | The migration. It's byte-identical to `supabase/migrations/20270110000000_user_profiles_phase2.sql` and idempotent, so running it twice is safe. Needs phase 1 (applied Dec 15, 2026). |
| `user_profiles_phase2_undo.sql` | Puts everything back: phase 1's bodies and grants for the three functions it replaces, then drops the new functions, columns and table. Idempotent. |
| `check_user_profiles_phase2.sql` | A read-only check. It prints `CHECK|f|f|f|f|f|f|f` before the change and `ok|t|t|t|t|t|t|t` after. |

Tested on a throwaway Postgres with `supabase/tests/run_user_profiles_phase2.sh`. It builds the phase 1 database, checks, applies the change twice, compares the
migration mirror, runs the behaviour tests (`user_profiles_phase2_test.sql`: venue rules, claim, approval, owner edit, guest cards, delete account with the
sign-in account deleted afterwards, the data download, anon refused), asserts the grants, runs the undo twice, confirms phase 1 is whole, applies again and
re-runs the phase 1 tests. It ends with `USER PROFILES PHASE 2 ALL OK`.

Read-only pre-checks on production (Dec 15, 2026): every column and table the change reads or writes exists (venues phone / bio / website / socials /
aliases / source, events.venue_id / removed_at / owner_id, party_uploads.key, ticket_seats pass / pay-link columns, ticket_passes.created_by,
pay_links.creator_id, he_private.email_consent and email_sends, user_roles.granted_at); `venue_managers`, `role_requests.venue_id` and `new_venue`
don't exist yet; `party_requests.user_id` is ON DELETE CASCADE today.

## What running `user_profiles_phase2.sql` on production does

1. **Creates `public.venue_managers`** (venue, account, who added it, when). It's who may edit a venue page besides admins. RLS on, every client privilege
   revoked: only the functions below touch it. It starts empty.
2. **Adds two columns to `role_requests`**: `venue_id` (the venue being claimed; set to null if that venue is deleted) and `new_venue` (the details of a
   venue that isn't listed yet, a JSON object up to 2,000 characters). Existing rows don't change.
3. **Changes `party_requests.user_id`** (birthday packages): it may now be empty, and deleting an account sets it to null instead of deleting the
   booking. Today deleting an account would delete that person's birthday packages with it. No rows change.
4. **Venue pages**: new functions `venue_page_search`, `request_venue_claim`, `my_venues`, `venue_update` (signed-in), plus internal `he_venue_clean`
   (the one rule set the claim form and the edit form share: name 2 to 80, address, city and state required; ZIP, phone, website, Instagram and About up
   to 500 optional; websites saved as https), `he_can_manage_venue` and `he_venue_json`. A rename keeps the old name in the venue's aliases so events
   spelled the old way still match.
5. **Replaces three phase 1 functions** (their phase 1 bodies are in the undo file):
   - `he_role_request_json` adds venue_id and new_venue.
   - `admin_review_role_request`: the DJ branch is unchanged. Approving a venue claim gives the venue role, links the existing venue (or creates the
     one that wasn't listed, with source 'claim') and adds a venue_managers row, in the same transaction.
   - `admin_list_role_requests` is dropped and recreated with five more columns: venue_id, venue_name, venue_address, how many other accounts
     already manage it, new_venue. Grants restored to authenticated and service_role.
6. **Guest cards**: `guest_cards(kind, id)` returns the display name a guest chose and their approved picture, for seats on a list the caller already
   sees (the door list for the event's owner or an admin; a pay link's list for admins; a promoter pass for its maker, the event's owner or an admin; a
   birthday package for its host, the event's owner or an admin). Nothing for anyone else, never to anon. It uses the same profile name and
   approved-picture rule as phase 1's `profile_cards_for`, but works from seat ids, which is what those screens have.
7. **Delete account**:
   - `account_delete_check()` lists what blocks deleting (admin; upcoming events you own; promoter passes or pay links you made; upcoming birthday
     packages you host; venue or DJ pages only you manage) with a reason for each, plus your upcoming-ticket and booking counts.
   - `release_my_page(kind, id)` lets you stop managing a venue or DJ page (the page stays).
   - `account_anonymize(user)`, **service role only**, called by `/api/rsvp/account-delete` after you type DELETE. It re-checks the blockers, then keeps
     every booking, ticket, pass claim and birthday package as "Deleted user" with no contact (reservations: name 'Deleted user', email
     'deleted@invalid', no account; seats: holder name 'Deleted user'; package names, honoree, notes and photo cleared), deletes your package uploads,
     unlinks DJ pages and removes your page / venue manager rows, clears you as owner of past events, deletes your role requests, profile and
     notifications, your email consent row and unsent emails, and blanks the address on sent ones. It writes an audit row and returns the picture and
     upload file keys for the server to delete. The server then deletes those files from R2 and deletes the sign-in account (Supabase Auth admin API).
8. **Download my data**: `my_data_export()` returns your profile, roles, role requests, bookings, tickets, birthday packages, passes you made and claimed,
   events you posted, follows, badges, and pages and venues you manage. The browser adds the sign-in account basics and saves it as a JSON file.
9. **Grants**: signed-in users (and the service role) may call the user functions and `he_venue_clean`; `he_can_manage_venue`, `he_venue_json`,
   `he_account_blockers` and `account_anonymize` are service-role only. Anon gets nothing new.
10. **What doesn't change**: no RLS change on existing tables, no edge functions, no emails to anyone, no existing rows change. `he_can_create` still
    decides posting (a venue claim gives the venue role, as approving a venue request already does).

## Apply, check, undo (owner's OK first)

```
-- SQL editor, project amcigukirevotwxzjlxq
\i check_user_profiles_phase2.sql      -- expect CHECK|f|f|f|f|f|f|f
\i user_profiles_phase2.sql
\i check_user_profiles_phase2.sql      -- expect ok|t|t|t|t|t|t|t
-- to undo: user_profiles_phase2_undo.sql. This drops venue managers and venue claims made since. party_requests.user_id goes back to NOT NULL
-- only when no package has lost its account (accounts deleted in between keep their bookings).
```

The app is safe either way. Until this runs every phase 2 call answers "not deployed": Profile shows no Venues / Sign-in methods / Download / Delete
rows, the Venues tab in Admin → Access is hidden, venue pages show no claim or edit link, and every guest list shows the names it shows today.
