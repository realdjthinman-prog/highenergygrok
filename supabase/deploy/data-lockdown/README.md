# Data lockdown

Closes columns and tables that were readable through the public API by accident (events.owner_id, created_by, legacy_created_by, payee_stripe_account and other internals, venues.phone, user_badges, tickets, ticket_slots, flyer_uploads, event_media, internal views).

Run order (each file is the same as its `supabase/migrations/` twin):

1. `data_lockdown.sql` (part 1). Safe at any time: nothing the old app reads is taken away. Adds `my_event_ids()` and `my_events()` that the new frontend uses.
2. Deploy the frontend (it names its events columns, see `src/lib/eventColumns.js`, and asks `my_event_ids()` which events are mine).
3. `data_lockdown_events.sql` (part 2). Takes the private columns off `public.events`. **Never before step 2**: the old app reads `select *` and would show an empty feed.
4. `check_data_lockdown.sql`: every row `true`.

Undo: `data_lockdown_events_undo.sql` (part 2) and `data_lockdown_undo.sql` (part 1). Part 2's undo is always safe to run.

Adding an events column later: grant it in a migration (`grant select (new_col) on public.events to anon, authenticated;`) AND add it to `EVENT_COLUMNS` in `src/lib/eventColumns.js`; `npm test` fails if they differ. Never `select('*')` on events.
