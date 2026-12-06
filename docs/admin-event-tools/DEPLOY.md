# Admin event tools: deploy steps

Branch `feat/admin-event-tools`. All pastes go in the Supabase SQL editor, in this order. Each one is safe to run twice.
Before step 1: Web Dev's `20261212000000_event_edit.sql` (already on main) should be in; `20261210010000_user_calendar_entries.sql` is optional (saver notices start once it is in).

| # | Paste | Expected |
|---|---|---|
| 1 | [20261213000000_admin_event_tools.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/feat/admin-event-tools/supabase/migrations/20261213000000_admin_event_tools.sql) | "Success. No rows returned". |
| 2 | [02_claim_unowned_preview.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/feat/admin-event-tools/supabase/deploy/admin-event-tools/02_claim_unowned_preview.sql) (read only) | One json cell: `"mode": "preview"`, `"admins_total": 1`, `"admin_user_id"` = your admin id, `"unowned_before"` about 301 (every imported event; the 12-05 feed check counted 301), minus anything posted through the app since sign-in went live. If it stops with "app_admins has N rows", put the admin's id or email between the quotes and run again. |
| 3 | [03_claim_unowned_apply.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/feat/admin-event-tools/supabase/deploy/admin-event-tools/03_claim_unowned_apply.sql) (same parameter as 2) | `"mode": "applied"`, `"assigned"` = step 2's `unowned_before`, `"unowned_after": 0`. A second run says `"assigned": 0`. |
| 4 | [04_remove_unapproved_preview.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/feat/admin-event-tools/supabase/deploy/admin-event-tools/04_remove_unapproved_preview.sql) (read only) | 5 rows: 3 `requested` (GOOD VYBZ ONLY THE OFFICIAL CANCER SZN, JERK X JOLLOF DETROIT, THE LAGOS Party), 2 `denied` (Corona Chicken & Beats Sunset Party, TROPICAL FRIDAY Pajama Party), `removed_at` empty. 0 rows = never migrated: skip 5. |
| 5 | [05_remove_unapproved_apply.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/feat/admin-event-tools/supabase/deploy/admin-event-tools/05_remove_unapproved_apply.sql) | 5 rows (0 on a second run). Soft remove through `remove_event`, audited. Undo: [05b_restore_unapproved.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/feat/admin-event-tools/supabase/deploy/admin-event-tools/05b_restore_unapproved.sql) -> 5 rows. |
| 6 | [06_check.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/feat/admin-event-tools/supabase/deploy/admin-event-tools/06_check.sql) (read only) | `unowned_events 0 \| unapproved_left 0 \| audit_claims = step 3 \| audit_removals >= 5 \| audit_merges = merges already run \| triggers 4 \| rpcs 10 \| anon_reads_audit false`. |

Then deploy the app (Vercel builds the branch once it is merged). Nothing else is needed: the feed already hides hidden/discontinued rows and shows cancelled/postponed ones for 48 hours.

## What changes
- **Ownership**: every new event gets `owner_id = auth.uid()` on insert (trigger, so every path). Existing null-owner events go to the admin (steps 2-3, one audit row each).
- **Cancel / postpone**: a reason is required (in the Edit sheet too: `edit_event` goes through `update_event`); `status_changed_at` is stamped on every status change (any path, including the flyer engine); the card banner shows the reason under CANCELLED / POSTPONED; people who saved the event (`user_calendar_entries`, if that table is live) get an in-app notice: "<title> has been cancelled" + the reason. Email/push is a marked hook in `he_notify_savers`, not built. Back to "On" clears the reason.
- **Hide / discontinue** (admins, checked against `app_admins` in the database): buttons on each row of My events -> All events. All events now has search (title, venue, address, or a date like 2026-12-19 or 12/19/2026), a filter (live, hidden, discontinued, cancelled, removed, no owner) and pages of 25 instead of the 200-row cap.
- **Audit log** (`admin_audit_log`, admins read only): admin edits/removes/restores on someone else's event, hide/discontinue, owner changes, lineup changes, every SQL-editor action through these RPCs, merges and merge undos (the merges already run are backfilled once).
- **Owner reassign**: All events -> Owner -> search by name or email -> pick.
- **Lineup**: "Lineup" on every event row: owner/admin add (existing person or a new one), remove, reorder, change role; the text fallback (performers / hosts / sponsors / promoter) is kept in step. New tab "Listed on": events where you are listed through your linked profile, with "Remove me" (the only change a listed person can make). Linked people still cannot approve media on others' events.

## Re-run note
Re-run `20261213000000_admin_event_tools.sql` after any re-run of `20261209000000_auth_ownership.sql` (that file redefines `update_event`, `remove_event`, `restore_event` without the audit and the reason).

## Tests
`PGHOST=/tmp PGPORT=<port> PGUSER=postgres bash supabase/tests/run_admin_event_tools.sh` (throwaway local Postgres, live column types).
