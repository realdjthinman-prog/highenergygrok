# Cancel and remove promoter passes / giveaway tickets

NOT APPLIED to production. Apply only after the owner's OK.

1. Before: `check_cancel_pass.sql` -> `CHECK|false|false|false|false|false|false|false|false`.
2. Apply `cancel_pass.sql` (same as `supabase/migrations/20270126000000_cancel_passes.sql`). Safe to re-run.
3. After: check -> `ok|true|true|true|true|true|true|true|true`.
4. Undo: `cancel_pass_undo.sql` (twice is safe). Passes canceled meanwhile stay closed with their tickets voided.

What it does: adds `ticket_passes.cancelled_at` / `cancelled_by` (soft cancel, nothing deleted) and a `cancel` action on
`tkt_pass_manage` (the existing `pass-manage` API action, owner or event manager only). Cancel closes the pass, voids every
unclaimed unit and every claimed ticket nobody paid for (with a new QR secret, so the door shows "Cancelled ticket"), revokes its
links, and stamps `cancelled_at`. A ticket a guest paid for is kept (refund it first). A canceled pass counts only still-claimed
tickets toward the giveaway cap (0 when nothing paid was kept). Its links answer `cancelled` ("This pass has been canceled"),
including named links unless a live pass reuses the name. The passes list hides canceled passes behind "Show N canceled passes".

Until this SQL is applied, the new Cancel button answers "Unknown action" and nothing changes.

Local test: `PGHOST=/tmp PGPORT=<port> PGUSER=postgres supabase/tests/run_cancel_passes.sh` (throwaway database only).
