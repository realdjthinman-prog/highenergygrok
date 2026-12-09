-- Read-only. One row. Expected after abuse_protection.sql: status = ok, pending_events / rejected_events / restricted_users / banned_users = 0
-- until the first new account posts or an admin restricts someone; pending_limit = 3, daily_cap = 10; events_total = events_approved at first.
select case
  when to_regclass('public.user_restrictions') is null
    or to_regprocedure('public.admin_set_user_status(uuid,text,text)') is null
    or to_regprocedure('public.my_account_status()') is null
    or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name = 'moderation_status')
  then 'MISSING: paste supabase/deploy/abuse-protection/abuse_protection.sql'
  when exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'events' and policyname = 'he_events_read')
    or not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'events' and policyname = 'he_events_read_anon')
    or not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'events' and policyname = 'he_events_read_auth')
  then 'RE-RUN abuse_protection.sql: the open events read policy is back (an older migration was re-run), so pending events are public'
  when (select count(*) from pg_trigger where not tgisinternal and tgname in ('he_events_a_abuse_insert', 'he_events_a_abuse_update', 'he_events_notify_pending')) < 3
    or (select count(*) from pg_trigger where not tgisinternal and tgname = 'he_a_block_restricted') < 7
    or (to_regclass('public.reservations') is not null and not exists (select 1 from pg_trigger where tgname = 'he_a_reservations_gate' and not tgisinternal))
  then 'RE-RUN abuse_protection.sql: a trigger is missing'
  when (select position('he_user_status' in prosrc) from pg_proc where oid = 'public.he_can_create(uuid)'::regprocedure) = 0
    or (select position('user_content_standing' in prosrc) from pg_proc where oid = 'public.he_can_create(uuid)'::regprocedure) = 0
    or (select position('he_user_status' in prosrc) from pg_proc where oid = 'public.he_may_analyse(uuid)'::regprocedure) = 0
    or (select position('he_event_visible' in prosrc) from pg_proc where oid = 'public.list_event_media(uuid)'::regprocedure) = 0
    or (select position('he_event_visible' in prosrc) from pg_proc where oid = 'public.event_primary_media(uuid[])'::regprocedure) = 0
    or (select position('he_event_visible' in prosrc) from pg_proc where oid = 'public.event_series_occurrences(uuid)'::regprocedure) = 0
    or (select position('moderation_status' in prosrc) from pg_proc where oid = 'public.he_social_match(jsonb,text)'::regprocedure) = 0
  then 'RE-RUN abuse_protection.sql: an older migration was re-run and replaced one of the patched functions'
  when has_function_privilege('anon', 'public.admin_set_user_status(uuid,text,text)', 'execute')
    or has_function_privilege('anon', 'public.admin_review_event(uuid,text,text)', 'execute')
    or has_function_privilege('anon', 'public.my_account_status()', 'execute')
    or has_table_privilege('anon', 'public.user_restrictions', 'select') or has_table_privilege('authenticated', 'public.user_restrictions', 'select')
    or has_table_privilege('authenticated', 'public.user_restrictions', 'insert')
  then 'TOO OPEN: re-paste abuse_protection.sql'
  when not has_function_privilege('authenticated', 'public.admin_review_event(uuid,text,text)', 'execute')
    or not has_function_privilege('authenticated', 'public.my_account_status()', 'execute')
    or not has_function_privilege('anon', 'public.list_event_media(uuid)', 'execute')
  then 'BROKEN GRANTS: re-paste abuse_protection.sql'
  else 'ok' end as status,
  (select count(*) from public.events where to_jsonb(events) ->> 'moderation_status' = 'pending')  as pending_events,
  (select count(*) from public.events where to_jsonb(events) ->> 'moderation_status' = 'rejected') as rejected_events,
  (select count(*) from public.events where to_jsonb(events) ->> 'moderation_status' = 'approved') as events_approved,
  (select count(*) from public.events) as events_total,
  case when to_regclass('public.user_restrictions') is null then 0
       else (xpath('/row/c/text()', query_to_xml('select count(*) as c from public.user_restrictions where status = ''restricted''', false, true, '')))[1]::text::int end as restricted_users,
  case when to_regclass('public.user_restrictions') is null then 0
       else (xpath('/row/c/text()', query_to_xml('select count(*) as c from public.user_restrictions where status = ''banned''', false, true, '')))[1]::text::int end as banned_users,
  case when to_regprocedure('public.he_new_account_pending_limit()') is null then null
       else (xpath('/row/c/text()', query_to_xml('select public.he_new_account_pending_limit() as c', false, true, '')))[1]::text::int end as pending_limit,
  case when to_regprocedure('public.he_daily_event_cap()') is null then null
       else (xpath('/row/c/text()', query_to_xml('select public.he_daily_event_cap() as c', false, true, '')))[1]::text::int end as daily_cap;
