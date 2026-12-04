-- RETIRED / DO NOT RUN (belongs to the retired matching design; see supabase/archive/README.md).
-- Legacy import, part 1 (generic loader for the people/venues design in migrations/20261202230000_*): artists -> people,
-- venues -> venues, flyer_corrections -> flyer_corrections. Events are loaded by 15_*, linked (event_artists, venue_id) by 16_*.
-- NOTE: in the real High Energy backup `artists` and `event_artists` are EMPTY (people live in users/user_roles/event_participants);
-- those are handled by /workspace/he-migration (seed.sql). Use this file only with the matching migration's schema.
-- Idempotent: re-running updates/skips, never duplicates. One transaction (all or nothing).
-- Prereqs: 20261202230000_people_venues_matching.sql, 00_legacy_schema.sql, legacy_staging.sql.
-- Legacy column names are matched loosely via legacy.pick(); adjust the key lists below if your backup differs.
begin;
set local search_path = public, extensions;

-- ═══ 1. artists -> people ═══
create temporary table _a on commit drop as
select r.row_no,
       'artists:' || legacy.pick(r.data, array['id']) as lkey,
       legacy.pick(r.data, array['name','artist_name','stage_name','entertainer_name','title']) as name,
       public.normalize_handle(legacy.pick(r.data, array['instagram','instagram_handle','ig_handle','ig','ig_username','instagram_url'])) as handle,
       legacy.pick(r.data, array['type','role','category','kind','artist_type','entertainer_type']) as kind,
       legacy.pick(r.data, array['bio','description','about']) as bio,
       legacy.pick(r.data, array['image_url','image','photo','photo_url','profile_image','avatar','picture']) as image_url,
       legacy.pick(r.data, array['website','url','link']) as website,
       r.data
  from legacy.raw r where r.tbl = 'artists' and legacy.pick(r.data, array['id']) is not null;
delete from _a where name is null;

create temporary table _a1 on commit drop as
select a.*, public.normalize_name(a.name) as nname from _a a where public.normalize_name(a.name) is not null;
-- Duplicate groups: same IG handle = same person. A row WITHOUT a handle joins the handle group that has the same
-- normalized name, but only when that name has exactly one distinct handle ('DJ Mike @a' vs 'DJ Mike @b' stay separate).
create temporary table _a2 on commit drop as
select a.*, coalesce('ig:' || a.handle,
         (select 'ig:' || min(b.handle) from _a1 b where b.nname = a.nname and b.handle is not null
           having count(distinct b.handle) = 1),
         'n:' || a.nname) as dkey
  from _a1 a;
-- canonical row per duplicate group = lowest row_no
create temporary table _a3 on commit drop as
select a.*, first_value(a.lkey) over (partition by a.dkey order by a.row_no) as canon_key,
       row_number() over (partition by a.dkey order by a.row_no) as rn
  from _a2 a;

insert into public.people (name, roles, entertainer_types, instagram_handle, socials, bio, image_url, website, verified, source,
                           legacy_id, legacy_ids, aliases, legacy_data)
select c.name,
       array[legacy.role_from_text(c.kind)],
       case when legacy.role_from_text(c.kind) = 'entertainer' and c.kind is not null then array[c.kind] else '{}' end,
       c.handle,
       jsonb_strip_nulls(jsonb_build_object(
         'instagram', c.handle,
         'twitter',  legacy.pick(c.data, array['twitter','twitter_handle']),
         'facebook', legacy.pick(c.data, array['facebook','facebook_url']),
         'tiktok',   legacy.pick(c.data, array['tiktok','tiktok_handle']),
         'youtube',  legacy.pick(c.data, array['youtube','youtube_url']),
         'soundcloud', legacy.pick(c.data, array['soundcloud','soundcloud_url']),
         'spotify',  legacy.pick(c.data, array['spotify','spotify_url']))),
       c.bio, c.image_url, c.website, true, 'legacy',
       c.lkey,
       coalesce((select array_agg(m.lkey) from _a3 m where m.canon_key = c.lkey and m.rn > 1), '{}'),
       coalesce((select array_agg(distinct m.name) from _a3 m where m.canon_key = c.lkey and m.rn > 1 and m.nname <> c.nname), '{}'),
       c.data
  from _a3 c where c.rn = 1
on conflict (legacy_id) do update set
  bio = coalesce(public.people.bio, excluded.bio),
  image_url = coalesce(public.people.image_url, excluded.image_url),
  website = coalesce(public.people.website, excluded.website),
  instagram_handle = coalesce(public.people.instagram_handle, excluded.instagram_handle),
  legacy_ids = (select coalesce(array_agg(distinct x), '{}') from unnest(public.people.legacy_ids || excluded.legacy_ids) x),
  aliases = public.people.aliases || excluded.aliases;     -- trigger de-dupes

insert into legacy.map_people (legacy_key, person_id)
select a.lkey, p.id from _a3 a join public.people p on p.legacy_id = a.canon_key
on conflict (legacy_key) do update set person_id = excluded.person_id;

-- ═══ 2. venues -> venues ═══
create temporary table _v on commit drop as
select r.row_no,
       'venues:' || legacy.pick(r.data, array['id']) as lkey,
       legacy.pick(r.data, array['name','venue_name','title']) as name,
       legacy.pick(r.data, array['address','street','street_address','address1','address_line1','full_address']) as address,
       legacy.pick(r.data, array['city']) as city,
       legacy.pick(r.data, array['state','region','province']) as state,
       legacy.pick(r.data, array['zip','zipcode','postal_code','postcode']) as zip,
       legacy.to_float(legacy.pick(r.data, array['lat','latitude'])) as lat,
       legacy.to_float(legacy.pick(r.data, array['lng','lon','long','longitude'])) as lng,
       legacy.pick(r.data, array['timezone','time_zone','tz']) as tz,
       legacy.pick(r.data, array['place_id','google_place_id','googleplaceid']) as place_id,
       legacy.pick(r.data, array['website','url']) as website,
       legacy.pick(r.data, array['instagram','instagram_handle','ig_handle']) as ig,
       r.data
  from legacy.raw r where r.tbl = 'venues' and legacy.pick(r.data, array['id']) is not null;
delete from _v where name is null;

create temporary table _v2 on commit drop as
select v.*, pa.street, coalesce(v.city, pa.city) as city2, coalesce(v.state, pa.state) as state2, coalesce(v.zip, pa.postal_code) as zip2,
       public.normalize_name(v.name) as nname,
       public.normalize_address(coalesce(pa.street, v.address)) as naddr,
       public.normalize_name(coalesce(v.city, pa.city)) as ncity
  from _v v left join lateral public.parse_address(v.address) pa on true;
create temporary table _v3 on commit drop as
select v.*, coalesce(
         case when v.naddr ~ '^\d+ \S' then 'a:' || v.naddr || '|' || coalesce(v.ncity, '') end,
         'n:' || v.nname || '|' || coalesce(v.ncity, '')) as dkey
  from _v2 v where v.nname is not null;
create temporary table _v4 on commit drop as
select v.*, first_value(v.lkey) over (partition by v.dkey order by v.row_no) as canon_key,
       row_number() over (partition by v.dkey order by v.row_no) as rn from _v3 v;

insert into public.venues (name, address, city, state, postal_code, lat, lng, timezone, place_id, website, instagram_handle,
                           verified, source, legacy_id, legacy_ids, aliases, legacy_data)
select c.name, coalesce(c.street, c.address), c.city2, c.state2, c.zip2, c.lat, c.lng, c.tz, c.place_id, c.website, c.ig,
       true, 'legacy', c.lkey,
       coalesce((select array_agg(m.lkey) from _v4 m where m.canon_key = c.lkey and m.rn > 1), '{}'),
       coalesce((select array_agg(distinct m.name) from _v4 m where m.canon_key = c.lkey and m.rn > 1 and m.nname <> c.nname), '{}'),
       c.data
  from _v4 c where c.rn = 1
on conflict (legacy_id) do update set
  lat = coalesce(public.venues.lat, excluded.lat), lng = coalesce(public.venues.lng, excluded.lng),
  timezone = coalesce(public.venues.timezone, excluded.timezone),
  place_id = coalesce(public.venues.place_id, excluded.place_id),
  postal_code = coalesce(public.venues.postal_code, excluded.postal_code),
  legacy_ids = (select coalesce(array_agg(distinct x), '{}') from unnest(public.venues.legacy_ids || excluded.legacy_ids) x),
  aliases = public.venues.aliases || excluded.aliases;

insert into legacy.map_venues (legacy_key, venue_id)
select v.lkey, p.id from _v4 v join public.venues p on p.legacy_id = v.canon_key
on conflict (legacy_key) do update set venue_id = excluded.venue_id;

-- ═══ 4. flyer_corrections ═══
insert into public.flyer_corrections (field, original_value, corrected_value, flyer_url, legacy_id, legacy_data, created_at)
select coalesce(legacy.pick(r.data, array['field','field_name','field_corrected','type','key']), 'unknown'),
       legacy.pick(r.data, array['original_value','original','ai_value','ai_output','wrong','wrong_value','before','extracted']),
       legacy.pick(r.data, array['corrected_value','corrected','correct','correct_value','user_value','after','final','final_value']),
       legacy.pick(r.data, array['flyer_url','image_url','flyer']),
       'flyer_corrections:' || coalesce(legacy.pick(r.data, array['id']), r.row_no::text), r.data,
       coalesce(legacy.to_ts(legacy.pick(r.data, array['created_at','created','date','timestamp'])), now())
  from legacy.raw r where r.tbl = 'flyer_corrections'
on conflict (legacy_id) do nothing;

commit;
-- report
select 'people' as what, count(*) from public.people where legacy_id is not null
union all select 'venues', count(*) from public.venues where legacy_id is not null
union all select 'flyer_corrections', count(*) from public.flyer_corrections where legacy_id is not null;
