# Event edit + choose the cover (branch `feat/event-edit`)

What this adds: the event's owner (or an admin) gets an **Edit event** button on the event page. It opens a sheet with
**Details** (every field, pre-filled from what was read off the flyer) and **Cover & flyers** (pick which picture or video the
event card, the viewer and link previews lead with). Not in production until you OK it. One SQL paste is needed first.

Links: `B = https://github.com/realdjthinman-prog/highenergygrok/blob/feat/event-edit`

## 1. Paste the SQL (Supabase → SQL editor)

Paste the whole file and run it: [`event_edit.sql`](https://github.com/realdjthinman-prog/highenergygrok/blob/feat/event-edit/supabase/deploy/event-edit/event_edit.sql)

*Expected:* `Success. No rows returned`. Safe to run again. It adds one column (`events.primary_media_id`, empty for every
event) and three functions. It changes no event, flyer, lineup or category.

## 2. Check it

Paste and run: [`check_event_edit.sql`](https://github.com/realdjthinman-prog/highenergygrok/blob/feat/event-edit/supabase/deploy/event-edit/check_event_edit.sql)

*Expected:* one row: `status = ok`, `covers_set = 0`.

## 3. Try it on the Vercel preview of `feat/event-edit`

Vercel → project **highenergygrok** → **Deployments** → latest **Ready** row for branch `feat/event-edit` (the preview needs the
same Supabase variables as production; they are already set for Preview). Sign in with your admin email and password.

1. **Signed out:** no event card shows an Edit button.
2. **Signed in as admin:** every card shows a small **✎ Edit event** pill under the title.
3. **Edit details:** tap it → **Details** shows every field filled in. Change the description, **Save changes** → the sheet
   closes, the card shows the new text. Reload the page: it is still there.
4. **Read from the flyer:** on an event posted through the app, a field you changed shows *Read from the flyer: …  Use this* under
   it. Tap **Use this** to put the analysed value back. (Older, imported events have no stored flyer reading: you see
   "No flyer reading was kept for this event" and just the saved values.)
5. **No start time:** open an event with a start time → tap **No start time** under *Starts* → **Save**. The card shows the date
   only. Reload: still date only. (Nothing ever fills in a midnight time.)
6. **DJs / promoters:** add a line to *DJs / lineup*, **Save**. The card shows the new name as a chip; removing a line removes it.
7. **Cover:** open an event that says **+N more** → **Edit event → Cover & flyers**. The list shows *Main flyer* (marked
   **Cover**) and the event's other approved pictures / videos. Tap **Set as cover** on one → "Cover updated". Close the sheet:
   the card now leads with that picture. Tap the flyer: the viewer opens on the cover, then the main flyer, then the rest.
   Reload: still the cover. Tap **Set as cover** on *Main flyer* to go back.
   - A video with no still image shows "No still image, can't be the cover" (many old live videos).
   - Pending or removed media never appear here, and a cover that gets removed falls back to the main flyer by itself.
8. **Link preview:** after step 7, the shared link `…/e/<event id>` previews with the cover. To check without sharing:
   `curl -A "facebookexternalhit/1.1" https://<preview-url>/e/<event id> | grep og:image` (if Vercel Deployment Protection is on for previews,
   this needs the protection bypass; or just share the production link after merge and look at the preview).
9. **My events → Edit** uses the same form (and the same Cover & flyers list under **Flyers**).
10. **A different signed-in user (not the owner, not admin):** no Edit button on someone else's events. (Even a forged request
    is refused by the database.)

*Expected:* each line above behaves as described. Tell me only if one doesn't.

## Undo

Paste [`event_edit_undo.sql`](https://github.com/realdjthinman-prog/highenergygrok/blob/feat/event-edit/supabase/deploy/event-edit/event_edit_undo.sql)
→ `Success. No rows returned`. Every chosen cover is forgotten (cards show main flyers again). Edits already saved stay saved.
The app keeps working without the SQL: with it missing, no cover is applied and saving an edit shows an error instead.

## How it is protected

- The browser key stays read-only. Saving an edit and choosing a cover go through `edit_event` and `set_event_primary_media`, which
  allow only the event's `owner_id` or an `app_admins` user (the same `he_can_manage()` check as Remove, Re-read and Flyers).
- Only approved pictures / videos **of that event** can be the cover; the cover is read through a public function that returns
  approved rows only.
- Local test run (throwaway Postgres): `supabase/tests/run_event_edit.sh`.
