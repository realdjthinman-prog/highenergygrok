-- Read-only verification script for event_recaps_highlights_reports.sql
select 'table_event_review_highlights' as check_name,
       to_regclass('public.event_review_highlights') is not null as ok
union all
select 'table_recap_media_reports' as check_name,
       to_regclass('public.recap_media_reports') is not null as ok;

select relname as table_name, relrowsecurity as rls_enabled
  from pg_class
 where oid in ('public.event_review_highlights'::regclass, 'public.recap_media_reports'::regclass)
 order by relname;

select n.nspname || '.' || p.proname as fn
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in (
     'get_event_review_highlight',
     'set_event_review_highlight',
     'clear_event_review_highlight',
     'report_recap_media',
     'list_recap_media_reports',
     'resolve_recap_media_report'
   )
 order by fn;
