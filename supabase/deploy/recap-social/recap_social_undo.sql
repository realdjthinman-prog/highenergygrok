-- Rollback script for recap_social.sql. Removes recap comments and the going-count function.
-- Does not touch recap media, reviews, highlights or reports.
begin;

drop function if exists public.list_event_going_counts(uuid[]);
drop function if exists public.delete_recap_comment(uuid);
drop function if exists public.add_recap_comment(uuid, text);
drop function if exists public.list_recap_comments(uuid);
drop table if exists public.recap_comments;

commit;
notify pgrst, 'reload schema';
