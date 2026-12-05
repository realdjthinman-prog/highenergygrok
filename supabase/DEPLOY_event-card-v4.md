# Event card v4: deploy steps

One database change, for the card's Calendar button (save an event to your personal in-app calendar).
Nothing else in this release touches the database.

1. Supabase dashboard -> SQL Editor -> New query.
2. Paste all of `supabase/migrations/20261210010000_user_calendar_entries.sql` and Run -> "Success. No rows returned".
3. Check: `select count(*) from public.user_calendar_entries;` -> `0`.
4. Optional check that RLS is on: `select relrowsecurity from pg_class where relname = 'user_calendar_entries';` -> `true`.

Safe to run twice. Until it is run, the app still works: signed-in users who tap Calendar see
"Saving events isn't switched on yet" and nothing is saved; signed-out users get the sign-in prompt.

To undo: `drop table if exists public.user_calendar_entries;` (deletes every saved event).
