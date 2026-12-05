-- R2 media: read-only check. Changes nothing. Paste in the Supabase SQL editor any time after the r2_media migration.
-- Expected after the copy + verify (before the rewrite):
--   files_total ~347 (the inventory), verified = files_total - dead, dead 0-1 (a missing -thumb.webp), failed 0,
--   too_large 0, r2_public_base = your https://pub-....r2.dev address.
-- Expected after r2_rewrite.sql: still_legacy_refs = only refs to dead files (0-1), r2_refs ~ backed_up,
--   backed_up = rows_changed of the rewrite, broken_r2_refs = 0.
-- Expected after MEDIA_STORAGE=r2 and one test post: new_uploads_on_r2 >= 1.
with m as (select * from he_private.media_migration),
     base as (select value b from he_private.settings where key = 'r2_public_base')
select
  (select count(*) from m) as files_total,
  (select count(*) from m where status = 'verified') as verified,
  (select count(*) from m where status = 'copied') as copied_not_verified,
  (select count(*) from m where status = 'pending') as pending,
  (select count(*) from m where status = 'failed') as failed,
  (select count(*) from m where status = 'dead') as dead,
  (select count(*) from m where status = 'too_large') as too_large,
  (select round(coalesce(sum(bytes), 0) / 1024.0 / 1024 / 1024, 3) from m where status in ('copied','verified')) as gb_in_r2,
  (select b from base) as r2_public_base,
  (select count(*) from he_private.media_refs() r where r.rewrite) as still_legacy_refs,
  (select count(*) from he_private.media_url_backup where undone_at is null) as backed_up,
  (select count(*) from public.events e, base where e.flyer_url like base.b || '/%' or e.flyer_media_url like base.b || '/%') as events_on_r2,
  (select count(*) from public.events e, base where e.flyer_url like base.b || '/u/%' and e.created_at > (select min(rewritten_at) from he_private.media_url_backup)) as new_uploads_on_r2,
  -- an R2 URL whose key is not a verified copy (should never happen)
  (select count(*) from public.events e, base
    where (e.flyer_url like base.b || '/legacy/%' and not exists (select 1 from m where m.key = substr(e.flyer_url, length(base.b) + 2) and m.status = 'verified'))) as broken_r2_refs;

-- Problem files (empty is good):
select key, status, last_error, src, alt from he_private.media_migration where status in ('failed','dead','too_large') order by id;
