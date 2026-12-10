-- Undo of 20261231000001_data_lockdown_events.sql (part 2): every events column readable again (the old `select *` works).
-- The frontend of this release still works either way (it names its columns), so this is safe to run at any time.
grant select on public.events to anon, authenticated;
