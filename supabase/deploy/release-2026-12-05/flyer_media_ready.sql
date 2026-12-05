-- One-row version of the NOTICE check at the end of flyer_media_paste.sql (same three conditions), so it can be shown in
-- the final result of a combined paste. Read only.
select case
  when (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'events'
         and column_name in ('flyer_media_type', 'flyer_media_url')) <> 2 then 'MISSING: flyer_media columns'
  when to_regprocedure('public.set_event_flyer_media(text,text,text)') is null then 'MISSING: set_event_flyer_media()'
  when not exists (select 1 from storage.buckets where id = 'flyers')
    then 'NO: flyers bucket missing'
  when not coalesce((select file_size_limit is null or file_size_limit >= 52428800 from storage.buckets where id = 'flyers'), false)
    then 'NO: flyers bucket below 50 MB (Storage > Settings > Upload file size limit)'
  when not coalesce((select allowed_mime_types is null or allowed_mime_types @> array['video/mp4','video/quicktime','video/webm'] from storage.buckets where id = 'flyers'), false)
    then 'NO: flyers bucket does not allow mp4 / mov / webm'
  else 'ok' end as result;
