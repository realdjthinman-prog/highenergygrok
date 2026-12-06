-- Undo 20261218000000_user_follows.sql. DELETES every synced follow (devices keep their local copies). Safe to re-run.
drop table if exists public.user_follows cascade;
drop function if exists public.he_user_follows_check();
