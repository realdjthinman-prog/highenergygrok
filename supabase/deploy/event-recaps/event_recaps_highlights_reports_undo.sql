-- Rollback script for event_recaps_highlights_reports.sql
begin;

drop function if exists public.resolve_recap_media_report(uuid, text);
drop function if exists public.list_recap_media_reports(text);
drop function if exists public.report_recap_media(uuid, text, text);
drop function if exists public.clear_event_review_highlight(uuid);
drop function if exists public.set_event_review_highlight(uuid, text, uuid, smallint, text, text[], text);
drop function if exists public.get_event_review_highlight(uuid);

drop table if exists public.recap_media_reports;
drop table if exists public.event_review_highlights;

commit;
notify pgrst, 'reload schema';
