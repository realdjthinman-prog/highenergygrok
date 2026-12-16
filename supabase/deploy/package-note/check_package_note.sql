-- Read-only. After package_note.sql: ok|t|t|t|0 (guard function, trigger, constraint validated, package notes over 120 characters).
-- Before: CHECK|... (the columns say what is missing).
select case when g and tr and cv and over = 0 then 'ok' else 'CHECK' end || '|' || left(g::text, 1) || '|' || left(tr::text, 1) || '|' || left(cv::text, 1) || '|' || over
from (select
  exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'he_party_note_guard') as g,
  exists (select 1 from pg_trigger where tgrelid = 'public.party_requests'::regclass and tgname = 'party_requests_package_note' and not tgisinternal) as tr,
  coalesce((select convalidated from pg_constraint where conrelid = 'public.party_requests'::regclass and conname = 'party_requests_package_note_len'), false) as cv,
  (select count(*) from public.party_requests where kind = 'package' and char_length(note) > 120) as over) x;
