# Personal profile invites

NOT APPLIED to production. Apply only after the owner's OK.

1. Before: `check_profile_invites.sql` -> `CHECK|f|f|f|f|f|f|f`, and `n/a` for table reads.
2. Apply `profile_invites.sql` (same as `supabase/migrations/20270125000000_profile_invites.sql`). Safe to re-run.
3. After: check -> `ok|t|t|t|t|t|t|t`, table reads `false|false`.
4. Undo: `profile_invites_undo.sql` (twice is safe). Free-ticket passes already made stay as ordinary promoter passes.

Local test: `supabase/tests/profile_invites_test.sql` on a throwaway database with profiles + promoter passes.

## Seeding the list (after apply)

```sql
select public.admin_upsert_profile_invites('[
  {"phone": "3135550101", "display_name": "Chosen Name", "free_event_id": "552742ab-024b-4184-9423-0a79ceb35ddf"},
  {"phone": "3135550102", "display_name": "Another Name"}
]'::jsonb);
select public.admin_list_profile_invites();
```

Each row returns `url` (`https://highenergy.app/i/<code>`). `free_event_id` makes one free one-person pass (ADM tier by default) on the
promoter-pass engine; the event's giveaway cap and capacity apply. Re-sending a phone updates the name and keeps the same code and ticket.
