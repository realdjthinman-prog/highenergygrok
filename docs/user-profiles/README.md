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

- Show guest names and pictures in the promoter pass dashboard, the door scan and the birthday guest list, using `profile_cards_for`, which is already built.
- Promoter pages, venue owner editing, and Stripe Connect.
