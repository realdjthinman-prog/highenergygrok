# Flyer matching vs cancelled / postponed / hidden / archived events

NOT APPLIED. Run only with the user's own-words OK. Run `flyer_inactive_match.sql` (same file as `supabase/migrations/20261231250000_flyer_inactive_match.sql`), then `check_flyer_inactive_match.sql` (expect `t` on every row).
Undo: `flyer_inactive_match_undo.sql` (puts the live `he_find_candidate` / `submit_flyer_core` of 2026-12-11 back and drops the new functions; events already reactivated stay reactivated).

Local test: `PGHOST=/tmp PGPORT=<scratch> PGUSER=postgres supabase/tests/run_flyer_inactive_match.sh` (check fails before, migration twice, check passes, `flyer_inactive_match_test.sql`, undo twice, migration again).

Who may reactivate: an admin (any inactive event); the owner only for cancelled / postponed. Hidden and archived are admin-only because only admins can set them.
