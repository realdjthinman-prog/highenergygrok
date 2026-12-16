# Birthday packages: the guest's note (NOT applied)

Nothing here has been applied to production. Apply only with the owner's OK, in the Supabase SQL editor of project `amcigukirevotwxzjlxq` (never "mypgw").

1. `check_package_note.sql` (read-only): starts with `CHECK|`.
2. `package_note.sql` (same as `supabase/migrations/20270114000000_package_note.sql`). Idempotent. A trigger on `party_requests` (package rows only) that trims the note, keeps it plain text, drops it when the host switched the note off on that package, and refuses more than 120 characters; plus a CHECK constraint with the same limit.
3. `check_package_note.sql` again: must say `ok|t|t|t|0`.

Undo (safe twice, deletes nothing): `package_note_undo.sql`.

Until it is applied the site already works: the form and the API (`party-book`) trim the note to 120 characters and drop it when the note is off, and the old database limit (1000) still accepts it. No new column, so nothing breaks before or after.

Tested on a scratch Postgres: `PGHOST=/tmp PGPORT=... PGUSER=... supabase/tests/run_package_note.sh` (runs `run_birthday_packages.sh` first, then this file twice, the mirror `cmp`, check before and after, `package_note_test.sql`, the birthday package tests again, the undo twice and the file again).
