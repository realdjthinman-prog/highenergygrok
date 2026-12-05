
-- Step 3 of 3: check (read only). Every line should say OK.
do $$
declare ok boolean;
begin
  select count(*) = 2 into ok from information_schema.columns
   where table_schema = 'public' and table_name = 'events' and column_name in ('flyer_media_type', 'flyer_media_url');
  raise notice 'events.flyer_media_type + flyer_media_url: %', case when ok then 'OK' else 'MISSING' end;
  ok := to_regprocedure('public.set_event_flyer_media(text,text,text)') is not null;
  raise notice 'set_event_flyer_media(): %', case when ok then 'OK' else 'MISSING' end;
  select count(*) = 0 into ok from public.events where flyer_media_type is distinct from 'image' and flyer_media_url is null;
  raise notice 'no animated event without a file: %', case when ok then 'OK' else 'PROBLEM' end;
  if not exists (select 1 from storage.buckets where id = 'flyers') then
    raise notice 'flyers bucket: NO (missing)';
    raise notice 'flyers bucket allows 49 MB: NO (bucket missing)';
    raise notice 'flyers bucket allows mp4 / mov / webm: NO (bucket missing)';
  else
    ok := coalesce((select file_size_limit is null or file_size_limit >= 51380224 from storage.buckets where id = 'flyers'), false);
    raise notice 'flyers bucket allows 49 MB: %', case when ok then 'OK' else 'NO (below 49 MB; see step 0 / project upload limit)' end;
    ok := coalesce((select allowed_mime_types is null or allowed_mime_types @> array['video/mp4','video/quicktime','video/webm'] from storage.buckets where id = 'flyers'), false);
    raise notice 'flyers bucket allows mp4 / mov / webm: %', case when ok then 'OK' else 'NO' end;
  end if;
end $$;
