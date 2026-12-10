-- Undo social_notify.sql. Drops only what it added; social_sets / social_posts and every other social_* function stay.
drop trigger if exists social_notify_after_write on public.social_sets;
drop function if exists he_private.social_notify_trg();
drop function if exists public.social_notify_claim(integer);
drop function if exists public.social_notify_finish(bigint, boolean, text);
drop table if exists he_private.social_notify_outbox;
drop table if exists he_private.social_notify_config;
