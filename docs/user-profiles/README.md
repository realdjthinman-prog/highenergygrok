# User profiles: Phase 1

Planning page: "User profiles: starting from sign-up", with the owner's decisions of Dec 15, 2026:

- DJ is a role the owner approves.
- Guests get only a display name and a small picture.
- 18+ is a tick box.
- Five genres.
- City comes from the visitor's IP and can be edited.
- Instagram is the DJ link.
- Only the owner approves.

## What ships

| Piece | Where |
| --- | --- |
| Database (not applied yet) | `supabase/migrations/20270109000000_user_profiles.sql`, plus the undo and check files in `supabase/deploy/user-profiles/` |
| Pure rules (names, steps, where the welcome may open, the booking check, city, pictures) | `src/lib/profile.js` (tests: `src/lib/profile.test.mjs`) |
| Browser API, with a fallback while the migration isn't live | `src/lib/profileApi.js` |
| Welcome sheet: steps 1 to 6, the booking check, and the `/welcome` page | `src/components/profile/WelcomeSheet.jsx`, `ProfileGate.jsx`, `src/pages/Welcome.jsx` |
| Shared fields (edit always matches create) | `src/components/profile/ProfileFields.jsx`, used by both `WelcomeSheet` and `ProfileEditSheet` |
| DJ application | `src/components/profile/DjApply.jsx`, `/profile/dj` |
| Admin | `/admin/access` gets a DJs tab, and `/admin/flags` shows profile pictures with Keep and Remove |
| Server (no new Vercel function) | `api/_lib/profileActions.js`, mounted in `api/rsvp/[action].js`: `GET /api/rsvp/profile-city` and `POST /api/rsvp/profile-avatar`. `api/media-upload.js` accepts `kind: 'avatar'`. |

## Rules

- **Welcome sheet**:
  - Opens only on calm pages: home, profile, calendar, genre, DJ and venue pages.
  - Never opens on sign-in, a claim, checkout, a ticket, a pass, the door, a package, admin, or a deep link carrying `?reserve=`, `?package=`, `?focus=` and similar.
  - Finishing sets onboarded. Skipping or closing twice also sets it.
- **Booking check**: `requireContact` also needs the 18+ tick once profiles are live. A phone-only account still needs a name and an email. The check is step 1 on its own. This is a browser check: the reserve and checkout functions in the database don't enforce 18+.
- **Pictures**:
  - Any signed-in account can add one. The browser resizes it to 256 px, and uploads are limited to 2 MB and to the account's `avatars/<uid>/` folder.
  - The server checks each picture with the flyer content categories, mirrored from `supabase/functions/_shared/moderation.ts`: none means shown, low means held for review, high means refused with a strike.
  - If the check can't run (no key, timeout, an unreadable answer), the picture is held for review. It's never shown without a check.
  - Others only ever see approved pictures.
- **City**: suggested from Vercel's IP headers. The server stores nothing, and only the text the person keeps is saved.
- **DJ**: a person searches the existing people, picks "This is me" or "I'm not listed", and adds their Instagram. Approving in /admin/access links the page. DJ adds the verified mark (`PUBLIC_ROLES`) but never posting access (`ROLES` is still promoter and venue).

## Fallback before the migration

`my_profile` answering PGRST202, 42883 or 404 sets `profileStore.available = false`. Then:

- There's no welcome sheet.
- The old phone contact sheet (`ContactPrompt`) runs.
- The profile page renders as before.
- There's no DJ tab.
- The booking check asks only what it asked before.

Other errors, such as being offline, also fall back to the old behaviour for that visit.

## Follow-ups (not in Phase 1)

- Guest cards, promoter pages and venue owner editing: done in Phase 2 (below). Stripe Connect is still open.


# User profiles: Phase 2

Owner's choice, Dec 15, 2026: "Build all of it, including the leftover guest cards".

## What ships

| Piece | Where |
| --- | --- |
| Database (not applied yet) | `supabase/migrations/20270110000000_user_profiles_phase2.sql`, with the undo, check and a plain list of what it does in `supabase/deploy/user-profiles-phase2/` |
| Pure rules (sign-in methods, the venue form, delete copy, the download file, guest cards) | `src/lib/account.js` (tests: `src/lib/account.test.mjs`) |
| Browser API with its own "not deployed" fallback (never touches the phase 1 store) | `src/lib/accountApi.js` (`usePhase2`, `useGuestCards`) |
| Promoter pages | `/promoter/<slug>` (was `/p/<slug>`, which pass links share). Sitemap, crawler HTML, event-page links and "Presented by" use the new address. `/p/<slug>` that isn't a pass: 301 for crawlers, a client redirect for people. |
| Venue pages | `/profile/venue` claim (search, or "It's not listed" with the shared `VenueFields`); Admin → Access → Venues ("Approve and link"); `VenueEditSheet` from Profile → Your venue pages and from the venue page ("Edit page"). Venue pages show About and the website. |
| Sign-in methods | Profile → Ways to sign in: Google and Facebook through Supabase manual linking (`linkIdentity`), phone through `updateUser({ phone })` + the texted code. Never merges two existing accounts. |
| Download my data | Profile → Download my data: `my_data_export()` + the sign-in basics, as `highenergy-my-data-<date>.json` |
| Delete account | Profile → Delete account: blockers with the reason (venue / DJ pages can be let go right there), then type DELETE. `POST /api/rsvp/account-delete` (in `api/_lib/profileActions.js`): check as the user → `account_anonymize` (service role) → delete the picture and uploads from R2 → delete the auth user. |
| Guest cards | Door guest list and scan result (event / pay link), the event's pass dashboard, pass stats, and the birthday package's entries: the guest's display name and picture, else today's text. The door also shows "Name on ticket" when it differs. Uses a new `guest_cards` function (same name + approved-picture rule as `profile_cards_for`, but from seat ids, which is what those screens have). |

## Needs the owner

- **Allow manual linking** must be on for Google / Facebook linking: Supabase dashboard → Authentication → Sign In / Providers → "Allow manual linking"
  (`GOTRUE_SECURITY_MANUAL_LINKING_ENABLED`). It can't be read without a signed-in session; when it's off the Add button says "isn't switched on yet".
- Adding a phone sends one Twilio Verify text per attempt (the same cost as phone sign-in).
- Apply the SQL (own-words OK).

## Fallback before the migration

The first phase 2 call answering PGRST202 / 42883 / 404 sets `usePhase2() = false`: no Venues / Sign-in methods / Download / Delete rows, no "Run a venue?"
row, no Venues tab, no claim / edit link on venue pages, `/profile/venue` says claims open soon, and every guest list shows today's names. Promoter
pages at `/promoter/` need no SQL.

## Follow-ups (not in Phase 2)

- Venue logo upload (neither the claim nor the edit form has it, so they still match).
- The venue phone isn't shown publicly: anon has no SELECT on `venues.phone` today.
- Stripe Connect.
