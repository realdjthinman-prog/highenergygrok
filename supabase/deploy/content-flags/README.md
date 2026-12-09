# Content flags: AI check during the flyer read, strikes, reports, admin review

What it adds:
- **AI check, same Grok call:** the flyer read (analyse-flyer) now also rates the image for nudity / sexual, violence / gore, hate
  symbols / slurs, drugs-weapons promo (flag only), not an event flyer (flag only) and minors in a sexual context. No second call, no
  new service.
  - **High:** the upload can't be posted. The user sees a gold sheet ("This upload breaks the content rules and can't be posted. Repeat
    violations remove posting access."), and it counts as a strike right away, even if they never press Publish. No image is kept.
  - **Low:** it publishes **hidden**, with "Posted for review". The owner sees "Under review" in My events, and it shows in the admin
    Flags list.
  - The database enforces both in `submit_flyer`, so a modified app can't skip them. The Instagram / Facebook import (/import) goes
    through the same read and the same checks.
- **Strikes:** 3 strikes pause posting automatically (the user sees "Posting is paused on your account"). An admin can restore it,
  which also resets the count. My events shows a small `1/3` badge, or "Posting paused".
- **Report:** a small flag at the end of every event card, for signed-in users (not on their own events). One report per person per
  event, with optional reason chips. At 3 different reporters the event hides until an admin reviews it, and the owner sees "Under review".
- **Admin Flags list:** Profile → Flags, or `/admin/flags`. Each card shows the flyer, the reasons, the uploader and their strikes.
  - **Approve:** unhide and clear.
  - **Remove:** the event leaves the site, and the owner can't restore it.
  - **Warn:** a strike plus a notice.
  - **Suspend / Restore:** pause or restore posting.
- **Content rules:** "I agree to the content rules" (linking to /terms#content-rules) is required on the access request form and on
  the first upload. The database checks it on every publish.

## Order: edge function, then SQL, then web merge

1. **Edge function (Supabase dashboard → Edge Functions → analyse-flyer → Code).** Replace everything with
   `supabase/deploy/analyse-flyer.single-file.ts` and Deploy. Expected: "Deployed" / no error.
   - Until the SQL is in, the function still works: recording the read fails quietly (`moderation.record_error: "rpc_404"`), and flyers
     read as before.
   - A high read already answers `{blocked: true}` with no event details. The current (old) web app then shows an empty form, so keep
     the gap to the merge short.
2. **SQL (Supabase → SQL editor).** Paste `content_flags.sql` and Run. Expected: `Success. No rows returned.` It is safe to re-run.
   Then run `check_content_flags.sql`. Expect exactly one row:

   ```
   status | tables_locked | gate_suspends | submit_checks | reads_service | user_rpcs | admin_rpcs
   ok     | t             | t             | t             | t             | t         | t
   ```

   **What breaks between the SQL and the web merge:** publishing (promoters and venues, not admins) stops with "Agree to the content
   rules first". Nobody has agreed yet, and the old app has no checkbox. Reading flyers, the feed, editing, RSVP and the import list
   all keep working. Admins can still post.
3. **Web merge (Vercel).** The new app asks each promoter / venue to tick "I agree to the content rules" once, on their next upload,
   and posting works again.

Reverse order (web before SQL): the app works. The rules sheet doesn't show, the report flag answers "Couldn't send", and the Flags
list shows an error until the SQL is in.

## Re-run note

`content_flags.sql` replaces `he_can_create` (from `20261217000000_role_gated_create.sql`) and moves the `submit_flyer` wrapper (from
`20261219000000_social_flyer_import.sql`) to `he_private.submit_flyer_paths`. If either of those older files is ever pasted again,
paste `content_flags.sql` again afterwards. `check_content_flags.sql` shows `f` in `gate_suspends` / `submit_checks` when that is
needed.

## Undo

Paste `content_flags_undo.sql`. It puts back main's `he_can_create` and the social-import `submit_flyer`, and drops the moderation
tables and functions, deleting the flags, strikes, suspensions and agreements. Events hidden for review stay hidden, so unhide them
from My events → All events first if you want them back. Pair it with reverting the web merge. The edge function can stay: when it
can't record, it just returns `record_error`.

## Tested locally

`supabase/tests/run_content_flags.sh`, with a throwaway Postgres on the live column set:
- runs the migration twice, then the check
- runs `content_flags_test.sql`:
  - rules gate
  - low → hidden + flag
  - high → strike at read time; refused with and without the read id
  - another user's read id is ignored
  - 3 strikes → suspended (`he_can_create`, `he_may_analyse` and `submit_flyer` all refuse) → restore resets
  - reports: one per user, 3 hide, no self-reports
  - admin approve / remove (owner restore keeps it hidden) / warn / suspend
  - re-reads flag without a strike
  - admins are never flagged
- re-runs the social-import test on top
- runs the undo twice, then the migration again

No new Vercel env var and no new API file. The edge function uses the `SUPABASE_SERVICE_ROLE_KEY` that Supabase already sets.
