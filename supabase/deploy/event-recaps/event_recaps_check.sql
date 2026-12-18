-- Read-only verification script for event_recaps.sql
select 'table_event_reviews' as check_name,
       to_regclass('public.event_reviews') is not null as ok;

select 'rls_enabled' as check_name,
       relrowsecurity as ok
  from pg_class
 where oid = 'public.event_reviews'::regclass;

select 'indexes' as check_name,
       indexname
  from pg_indexes
 where schemaname = 'public'
   and indexname in (
     'event_media_recap_idx',
     'event_media_uploaded_by_idx',
     'event_reviews_event_created_idx',
     'event_reviews_user_idx'
   )
 order by indexname;

select 'functions' as check_name,
       n.nspname || '.' || p.proname as fn
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where (n.nspname = 'he_private' and p.proname in ('is_past_event', 'is_verified_attendee'))
    or (n.nspname = 'public' and p.proname in (
      'add_recap_media',
      'delete_recap_media',
      'list_event_recap_media',
      'list_event_reviews',
      'upsert_event_review',
      'delete_event_review',
      'list_event_recap_stats'
    ))
 order by fn;
