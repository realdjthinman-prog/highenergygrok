-- RETIRED / DO NOT RUN (belongs to the retired matching design; see supabase/archive/README.md).
-- Data-quality profile of the staged legacy data (reads legacy.raw only). Run by profile_legacy.sh on a throwaway DB.
set search_path = public, extensions;
\pset null '·'
\pset footer off
\echo '## 1. Rows staged per table'
select tbl, count(*) as rows, (select string_agg(k, ', ') from jsonb_object_keys((array_agg(data))[1]) k) as columns from legacy.raw group by tbl order by tbl;

create temporary table a as select row_no, legacy.pick(data, array['id']) id, legacy.pick(data, array['name','artist_name','stage_name','entertainer_name','title']) name,
  public.normalize_name(legacy.pick(data, array['name','artist_name','stage_name','entertainer_name','title'])) nname,
  public.normalize_handle(legacy.pick(data, array['instagram','instagram_handle','ig_handle','ig','ig_username','instagram_url'])) handle,
  legacy.pick(data, array['type','role','category','kind','artist_type','entertainer_type']) kind from legacy.raw where tbl='artists';
create temporary table v as select row_no, legacy.pick(data, array['id']) id, legacy.pick(data, array['name','venue_name','title']) name,
  public.normalize_name(legacy.pick(data, array['name','venue_name','title'])) nname,
  legacy.pick(data, array['address','street','street_address','address1','address_line1','full_address']) address,
  legacy.pick(data, array['city']) city, legacy.pick(data, array['state','region','province']) state,
  legacy.to_float(legacy.pick(data, array['lat','latitude'])) lat, legacy.to_float(legacy.pick(data, array['lng','lon','long','longitude'])) lng,
  legacy.pick(data, array['lat','latitude']) lat_raw,
  legacy.pick(data, array['timezone','time_zone','tz']) tz from legacy.raw where tbl='venues';
update v set address = address; -- no-op, keeps temp table analysed
create temporary table vn as select v.*, public.normalize_address(v.address) naddr, public.normalize_name(v.city) ncity from v;

\echo
\echo '## 2. Artists (people)'
select count(*) total, count(*) filter (where name is null) missing_name, count(distinct nname) distinct_normalized_names,
       count(*) filter (where handle is null) missing_instagram, count(distinct handle) distinct_handles from a;
\echo '-- type/role distribution'
select coalesce(kind,'(none)') kind, count(*) from a group by 1 order by 2 desc limit 15;
\echo '-- exact duplicate names (same normalized name): groups'
select nname, count(*) n, string_agg(id || coalesce(' @' || handle, ''), ', ') ids from a where nname is not null group by nname having count(*) > 1 order by n desc, nname limit 25;
\echo '-- same Instagram handle, different names'
select handle, count(*) n, string_agg(name, ' | ') names from a where handle is not null group by handle having count(distinct nname) > 1 order by n desc limit 25;
\echo '-- near-duplicate names (trigram similarity 0.7 - <1.0, different normalized names), top 30'
select x.name a_name, y.name b_name, round(similarity(x.nname, y.nname)::numeric, 2) sim from a x join a y on x.row_no < y.row_no and x.nname <> y.nname and x.nname % y.nname
 where similarity(x.nname, y.nname) >= 0.7 order by sim desc, x.name limit 30;
\echo '-- names that look like several people in one string'
select count(*) multi_name_artist_rows from a where name ~* '(,|&|/| \+ | and | x | feat\.? | ft\.? | b2b | vs\.? )';
select name from a where name ~* '(,|&|/| \+ | and | x | feat\.? | ft\.? | b2b | vs\.? )' order by name limit 15;

\echo
\echo '## 3. Venues'
select count(*) total, count(*) filter (where name is null) missing_name,
       count(*) filter (where address is null) missing_address,
       count(*) filter (where address is not null and naddr !~ '^\d+ ') address_without_street_number,
       count(*) filter (where city is null) missing_city, count(*) filter (where state is null) missing_state,
       count(*) filter (where lat is null or lng is null) missing_lat_lng,
       count(*) filter (where lat_raw is not null and lat is null) unparseable_lat,
       count(*) filter (where tz is null) missing_timezone from vn;
\echo '-- duplicate venues by normalized street address + city'
select naddr, ncity, count(*) n, string_agg(id || ':' || name, ' | ') venues from vn where naddr ~ '^\d+ ' group by naddr, ncity having count(*) > 1 order by n desc limit 25;
\echo '-- duplicate venue names (same normalized name + city)'
select nname, ncity, count(*) n, string_agg(id || coalesce(' ' || address, ''), ' | ') from vn where nname is not null group by nname, ncity having count(*) > 1 order by n desc limit 25;
\echo '-- near-duplicate venue names'
select x.name, y.name, round(similarity(x.nname, y.nname)::numeric, 2) sim from vn x join vn y on x.row_no < y.row_no and x.nname <> y.nname and x.nname % y.nname
 where similarity(x.nname, y.nname) >= 0.7 order by sim desc limit 20;

\echo
\echo '## 4. event_artists'
select count(*) rows,
  count(*) filter (where not exists (select 1 from a where a.id = legacy.pick(r.data, array['artist_id','artistid','entertainer_id','person_id']))) rows_with_unknown_artist,
  count(distinct legacy.pick(r.data, array['event_id','eventid'])) distinct_events,
  count(*) filter (where legacy.pick(r.data, array['role','type']) is null) rows_without_role
from legacy.raw r where tbl = 'event_artists';
select legacy.pick(data, array['role','type']) role, count(*) from legacy.raw where tbl='event_artists' group by 1 order by 2 desc limit 10;

\echo
\echo '## 5. events.promoter / events.performers (text)'
create temporary table et as select legacy.pick(data, array['id']) id, legacy.pick(data, array['promoter','promoters']) promoter, legacy.pick(data, array['performers','entertainers']) performers from legacy.raw where tbl='events';
select count(*) events, count(promoter) with_promoter, count(distinct promoter) distinct_promoter_values, count(performers) with_performers, count(distinct performers) distinct_performer_values from et;
\echo '-- separators found in performers (events containing each)'
select s.label, count(*) filter (where performers ~* s.re) events
  from et, (values ('comma', ','), ('ampersand', '&'), ('slash', '/'), ('plus', ' \+ '), ('" and "', ' and '), ('" x "', ' x '), ('feat/ft', ' (feat\.?|ft\.?|featuring) '),
                   ('b2b', 'b2b'), ('vs', ' vs\.? '), ('newline', E'\n'), ('semicolon', ';'), ('pipe', '\|'), ('json array', '^\s*\[')) s(label, re) group by s.label order by 2 desc;
\echo '-- separators found in promoter'
select s.label, count(*) filter (where promoter ~* s.re) events
  from et, (values ('comma', ','), ('ampersand', '&'), ('slash', '/'), ('" and "', ' and '), ('" x "', ' x '), ('newline', E'\n'), ('pipe', '\|')) s(label, re) group by s.label order by 2 desc;
\echo '-- how many names legacy.split_names finds per performers value'
select cardinality(legacy.split_names(performers)) names_found, count(*) events from et where performers is not null group by 1 order by 1;
\echo '-- distinct individual names after splitting (performers / promoter) and how many already exist as artists'
with n as (select distinct on (public.normalize_name(nm)) nm, public.normalize_name(nm) nn from et, unnest(legacy.split_names(performers)) nm order by public.normalize_name(nm)),
     p as (select distinct on (public.normalize_name(nm)) nm, public.normalize_name(nm) nn from et, unnest(legacy.split_names(promoter)) nm order by public.normalize_name(nm))
select 'performers' as src, (select count(*) from n) distinct_names, (select count(*) from n where nn in (select nname from a)) already_artists
union all select 'promoter', (select count(*) from p), (select count(*) from p where nn in (select nname from a));
\echo '-- 15 longest / most suspicious performer strings (review the split by eye)'
select performers, legacy.split_names(performers) as split from et where performers is not null order by length(performers) desc limit 15;
\echo '-- most frequent promoter values'
select promoter, count(*) from et where promoter is not null group by 1 order by 2 desc limit 15;

\echo
\echo '## 6. flyer_corrections'
select count(*) rows from legacy.raw where tbl='flyer_corrections';
select coalesce(legacy.pick(data, array['field','field_name','field_corrected','type','key']),'(none)') field, count(*) from legacy.raw where tbl='flyer_corrections' group by 1 order by 2 desc limit 15;

-- ═════════════ events & flyers (real backup shape) ═════════════
\echo '\n== events: totals =='
select count(*) as events,
       count(*) filter (where lower(legacy.pick(data,array['is_hidden'])) in ('t','true')) as hidden,
       count(*) filter (where lower(legacy.pick(data,array['is_recurring'])) in ('t','true')) as recurring,
       count(*) filter (where coalesce(legacy.pick(data,array['start_time']),'') = '') as no_start_time,
       count(*) filter (where coalesce(legacy.pick(data,array['start_time']),'') <> '' and legacy.parse_time(legacy.pick(data,array['start_time'])) is null) as unparseable_start_time,
       min(legacy.to_ts(legacy.pick(data,array['date']))) as first_event, max(legacy.to_ts(legacy.pick(data,array['date']))) as last_event
  from legacy.raw where tbl = 'events';

\echo '\n== flyer URL patterns (events.flyer_url) =='
select case when f is null or f = '' then '(empty)'
            when f like 'gs://%' then 'gs://'
            when f like '/storage/flyers/%' then '/storage/flyers/<file>   (old site, public)'
            when f like '/objects/%' then '/objects/uploads/<id>   (old site, private object)'
            when f ~* '^https?://[^/]*(replit\.dev|repl\.co|replit\.app)' then 'dead dev host'
            when f ~* '^https?://highenergy\.app/' then 'old site absolute URL (highenergy.app/...)'
            when f ~* 'storage\.googleapis\.com' then 'direct GCS https'
            when f ~* '^https?://' then 'other https'
            else 'other' end as pattern,
       count(*) as n, count(*) filter (where 'signed_url' = any(legacy.flyer_url_flags(f))) as signed_expiring
  from (select legacy.pick(data,array['flyer_url']) f from legacy.raw where tbl = 'events') x group by 1 order by 2 desc;

\echo '\n== flyer URLs shared by several events =='
select count(*) as flyer_urls_used_by_more_than_one_event from (
  select legacy.pick(data,array['flyer_url']) f from legacy.raw where tbl = 'events' group by 1 having count(*) > 1 and legacy.pick(data,array['flyer_url']) <> '') s;

\echo '\n== event_media =='
select legacy.pick(data,array['media_type']) as type, legacy.pick(data,array['status']) as status, count(*) as n,
       count(*) filter (where legacy.pick(data,array['event_id']) not in (select legacy.pick(data,array['id']) from legacy.raw where tbl='events')) as orphan_rows
  from legacy.raw where tbl = 'event_media' group by 1,2 order by 3 desc;
