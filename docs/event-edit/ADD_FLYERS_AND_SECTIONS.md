# Add a flyer from Edit, per-entertainer flyers, collapsible sections

No migration and no new SQL: everything below uses functions that already exist
(`reread_flyer`, `submit_flyer` with `p_choice = add_promo`, `check_flyer_duplicate`, `discard_uploads`, `remove_event_media`).

## Add a flyer to an existing event
- Where: Edit sheet > **Flyers** tab (was "Cover & flyers"), and My events > **Flyers**. Both render `PromoFlyersEditor`, which now starts with `AddFlyer`.
- Flow (`src/lib/addFlyer.js`, screen `src/components/AddFlyer.jsx`):
  1. pick a file; it is prepared and uploaded with the same code as Create (`prepareFlyerMedia`, `uploadFlyerMedia`);
  2. `/api/fingerprint` signs the stored bytes; `check_flyer_duplicate` stops it early if that exact file is already on THIS event (main or promo flyer);
  3. `analyse-flyer` reads it (`event_id` is sent, so the event's owner passes the role gate); a high content read stops here;
  4. `reread_flyer(p_apply = false)` is a dry run that returns the diff against this event; nothing is written;
  5. the owner sees what the flyer says, what differs, and one button: **Add as another flyer for this event** (`submit_flyer`, `add_promo`).
- What gets saved: the flyer as an approved promo flyer (24 h Undo), with its own reading kept on it (`event_media.extracted` + `diff`).
  New names and fill-ins (entertainers, hosts, a missing ticket link ...) are added to the event with provenance; anything that disagrees with the
  event stays with that flyer only and the event does not change. Removing the flyer takes back only what it alone added (`remove_event_media`).
- A flyer that prints a different date or venue gets a warning and a link to post it as its own event; the owner can still add it anyway.

## Duplicate scanning with one flyer per entertainer
`siblingFlyer(diff)` (src/lib/submitResult.js): same night and venue (no date / venue / address / status change) but an extra or different
entertainer / host, or another start / end time = "another flyer for this event". In Create:
- `updated_version` and `material` questions now pre-select **Add as another flyer for this event** (replace stays one tap away). Before, they
  pre-selected replace, which would have swapped one act's flyer for another's.
- a look-alike picture reported as "already posted" (dHash distance > 0, not the same file) gets an **add it as another flyer** choice instead of a dead end.
- the exact same file (distance 0) is still a duplicate and still adds nothing.

## Collapsible sections
`src/components/FormSection.jsx` + `src/lib/formSections.js`. Create (step 3) and Edit use the same sections: Title, Date & time, Venue, Lineup
(Create: "Lineup & matches"), Tickets, Free reservations (Edit), Details, Status (Edit). Lineup and Tickets start OPEN (the user's choice); all the others start closed and show a one-line summary of what is in the form. Which ones start open is `DEFAULT_OPEN_SECTIONS` in `src/lib/formSections.js`.
A section opens by itself for a missing title / date / venue, a validation error (`validateEventForm`), a missing cancel/postpone reason, or a venue / person
that still needs a match. An unsure flyer reading (year inferred, no time zone, low confidence) only adds a small "Check" tag to the closed section.
