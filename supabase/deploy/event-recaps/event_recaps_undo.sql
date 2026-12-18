-- Rollback script for event_recaps.sql
begin;

drop function if exists public.list_event_recap_stats(uuid[]);
drop function if exists public.delete_event_review(uuid);
drop function if exists public.upsert_event_review(uuid, smallint, text, text[]);
drop function if exists public.list_event_reviews(uuid);
drop function if exists public.list_event_recap_media(uuid);
drop function if exists public.delete_recap_media(uuid);
drop function if exists public.add_recap_media(uuid, text, text, text, text, text, integer, integer, integer);
drop function if exists he_private.is_verified_attendee(uuid, uuid);
drop function if exists he_private.is_past_event(uuid);

drop index if exists public.event_media_recap_idx;
drop table if exists public.event_reviews;

commit;
notify pgrst, 'reload schema';
