-- Backfill Instagram handles for DJs, promoters and venues on High Energy (branch feat/dj-social-tags).
-- NOT APPLIED. Run on production (amcigukirevotwxzjlxq) only after the owner OKs it.
-- Uses existing columns only: people.ig_handle + people.socials.instagram, venues.socials.instagram.
-- Never overwrites a handle that is already stored. people.ig_handle is unique, so when two records are the same
-- person / sound (e.g. 'Deej TJ' and 'DeeJT'), only the first gets ig_handle; the others get socials.instagram.
-- The site reads ig_handle first, then socials.instagram, so both show and tag the same way.
-- Undo: clear the handles listed below (they were all empty before).

begin;

-- DJ: VDJ Wada -> @vdj_wada (already stored; lookup OK; lookup OK)
-- already stored: update public.people set ig_handle = 'vdj_wada', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'vdj_wada'), updated_at = now()
--  where id = 'af6ab29a-273f-5584-b5b7-8f362d067667' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'vdj_wada' and o.id <> 'af6ab29a-273f-5584-b5b7-8f362d067667');

-- DJ: Thinman -> @realdjthinman (already stored (site owner); lookup OK)
-- already stored: update public.people set ig_handle = 'realdjthinman', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'realdjthinman'), updated_at = now()
--  where id = 'de9ec3eb-52ee-59d3-aafb-788398adfeee' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'realdjthinman' and o.id <> 'de9ec3eb-52ee-59d3-aafb-788398adfeee');

-- DJ: Blakito -> @djblakito (source list promoter-dj-sources.md; lookup OK, name 'blakito', Detroit posts; lookup OK)
update public.people set ig_handle = 'djblakito', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'djblakito'), updated_at = now()
 where id = '3ba54037-65d7-5b39-b844-01d385a93694' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'djblakito' and o.id <> '3ba54037-65d7-5b39-b844-01d385a93694');

-- DJ: DJ Marine -> @officialdjmarine (source list promoter-dj-sources.md; lookup OK, Detroit afrobeat posts; lookup OK)
update public.people set ig_handle = 'officialdjmarine', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'officialdjmarine'), updated_at = now()
 where id = '433c3d3d-c202-5ea4-9036-3ae51de48864' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'officialdjmarine' and o.id <> '433c3d3d-c202-5ea4-9036-3ae51de48864');

-- DJ: Dj Traxtion -> @one_bbc_traxtion_ (alias 'One BBC Traxtion'; lookup OK; named on VDJ Tobias's Club Caribbean post; lookup OK)
update public.people set ig_handle = 'one_bbc_traxtion_', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'one_bbc_traxtion_'), updated_at = now()
 where id = '1802dd7d-c4f7-5b86-b981-a56f01c76130' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'one_bbc_traxtion_' and o.id <> '1802dd7d-c4f7-5b86-b981-a56f01c76130');

-- DJ: Deej TJ -> @deejtj (lookup OK, name 'Deej Tj', Detroit NYE posts; lookup OK)
update public.people set ig_handle = 'deejtj', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'deejtj'), updated_at = now()
 where id = 'b77270e5-e5a5-5bdb-98a8-b039b811dd51' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'deejtj' and o.id <> 'b77270e5-e5a5-5bdb-98a8-b039b811dd51');

-- DJ: DeeJT -> @deejtj (same person as Deej TJ (shared events); stored in socials only (ig_handle is unique); lookup OK)
update public.people set socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'deejtj'), updated_at = now()
 where id = '46521d20-d421-507a-98eb-d8fa01592743' and ig_handle is null and nullif(socials->>'instagram', '') is null;

-- DJ: VDJ Tobias -> @vdjtobias (lookup OK; posted 'Christmas Done, Party Done' at Club Caribbean, the event he is linked to; lookup OK)
update public.people set ig_handle = 'vdjtobias', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'vdjtobias'), updated_at = now()
 where id = 'a8b55567-7bd9-56ba-8c1a-7a8d2b5dcd2a' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'vdjtobias' and o.id <> 'a8b55567-7bd9-56ba-8c1a-7a8d2b5dcd2a');

-- DJ: Killaface Sound -> @killafacesound (lookup OK, name Killafacesound, 'Loading Detroit'; named on VDJ Tobias's Club Caribbean post; lookup OK)
update public.people set ig_handle = 'killafacesound', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'killafacesound'), updated_at = now()
 where id = 'ccdc796e-5f55-5080-91c6-ad5485ad85a6' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'killafacesound' and o.id <> 'ccdc796e-5f55-5080-91c6-ad5485ad85a6');

-- DJ: Killaface Soundstation -> @killafacesound (same sound as Killaface Sound; stored in socials only (ig_handle is unique); lookup OK)
update public.people set socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'killafacesound'), updated_at = now()
 where id = '49a77c47-8433-5e01-ac3e-a3bc70b78eeb' and ig_handle is null and nullif(socials->>'instagram', '') is null;

-- DJ: DJ LENS -> @djlens509 (lookup OK; posts 'DJ LENS & FRIENDS IN PHILADELPHIA'; lookup OK)
update public.people set ig_handle = 'djlens509', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'djlens509'), updated_at = now()
 where id = '3db6f6f1-63aa-53c4-9cc2-ae4aba8c9e90' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'djlens509' and o.id <> '3db6f6f1-63aa-53c4-9cc2-ae4aba8c9e90');

-- DJ: DJ SMOY -> @djsmoy (lookup OK; posts the Strand DC konpa vs raboday event; lookup OK)
update public.people set ig_handle = 'djsmoy', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'djsmoy'), updated_at = now()
 where id = '6194f520-df4c-4f1f-a7f9-64c682359cfa' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'djsmoy' and o.id <> '6194f520-df4c-4f1f-a7f9-64c682359cfa');

-- DJ: DJ856Q -> @dj856q (lookup OK, name 'DJ 856Q'; lookup OK)
update public.people set ig_handle = 'dj856q', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'dj856q'), updated_at = now()
 where id = 'aef377d6-362c-41f3-a9f0-4a03dac79fa0' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'dj856q' and o.id <> 'aef377d6-362c-41f3-a9f0-4a03dac79fa0');

-- DJ: @_taelil -> @_taelil (the record name is the handle; lookup OK, display name iamdjtaelil; lookup OK)
update public.people set ig_handle = '_taelil', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', '_taelil'), updated_at = now()
 where id = 'ece672f6-9402-54c0-8ba2-192790dfa8e0' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = '_taelil' and o.id <> 'ece672f6-9402-54c0-8ba2-192790dfa8e0');

-- DJ: DJ PAPA G -> @dj_papa_g (source list; lookup OK; lookup OK)
update public.people set ig_handle = 'dj_papa_g', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'dj_papa_g'), updated_at = now()
 where id = '60ff5e96-726c-5bdf-8175-6b05e52cef05' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'dj_papa_g' and o.id <> '60ff5e96-726c-5bdf-8175-6b05e52cef05');

-- DJ: DJ Ringo -> @djringochicago (source list; lookup OK; lookup OK)
update public.people set ig_handle = 'djringochicago', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'djringochicago'), updated_at = now()
 where id = '1598ae0a-d545-5d7a-91de-fe9bd493fda4' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'djringochicago' and o.id <> '1598ae0a-d545-5d7a-91de-fe9bd493fda4');

-- DJ: DJRINGO -> @djringochicago (same DJ as DJ Ringo; stored in socials only (ig_handle is unique); lookup OK)
update public.people set socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'djringochicago'), updated_at = now()
 where id = '1afc60ca-4203-5220-a9c6-7764050f05a9' and ig_handle is null and nullif(socials->>'instagram', '') is null;

-- DJ: Phaze -> @deejay_phaze (source list (DJ Phaze); lookup OK; lookup OK)
update public.people set ig_handle = 'deejay_phaze', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'deejay_phaze'), updated_at = now()
 where id = 'c77d6a6b-3bb3-5fa2-b595-930a4abe9c24' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'deejay_phaze' and o.id <> 'c77d6a6b-3bb3-5fa2-b595-930a4abe9c24');

-- DJ: wosolow -> @wosolow (source list; lookup OK, posts Wild Hare Jan 2; lookup OK)
update public.people set ig_handle = 'wosolow', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'wosolow'), updated_at = now()
 where id = 'ee066b0a-52c3-5dd1-a98d-3a416671fbee' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'wosolow' and o.id <> 'ee066b0a-52c3-5dd1-a98d-3a416671fbee');

-- DJ: DJ KIRSH -> @djkirshmusic (source list; lookup OK, posts NOTO Philadelphia; lookup OK)
update public.people set ig_handle = 'djkirshmusic', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'djkirshmusic'), updated_at = now()
 where id = '5cd71ed5-941a-5b7b-853b-4b865df17c9a' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'djkirshmusic' and o.id <> '5cd71ed5-941a-5b7b-853b-4b865df17c9a');

-- DJ: DUTTY FRASS -> @dutty__frass (source list; lookup OK; lookup OK)
update public.people set ig_handle = 'dutty__frass', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'dutty__frass'), updated_at = now()
 where id = 'cce6e8c5-c2f5-5c4d-aa16-9f6056cdc3b8' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'dutty__frass' and o.id <> 'cce6e8c5-c2f5-5c4d-aa16-9f6056cdc3b8');

-- DJ: THE DINERO CREW -> @thedinerocrew (source list; lookup OK; lookup OK)
update public.people set ig_handle = 'thedinerocrew', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'thedinerocrew'), updated_at = now()
 where id = '8b82ce27-a1bf-5528-a485-08b2b86c1dfd' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'thedinerocrew' and o.id <> '8b82ce27-a1bf-5528-a485-08b2b86c1dfd');

-- DJ: SUPA ROCK -> @suparockintl_official (source list; lookup OK, posts Alpha Omega NYE in Jessup MD; lookup OK)
update public.people set ig_handle = 'suparockintl_official', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'suparockintl_official'), updated_at = now()
 where id = 'bf5ca81f-2218-5569-895d-dc4d026e1955' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'suparockintl_official' and o.id <> 'bf5ca81f-2218-5569-895d-dc4d026e1955');

-- DJ: SUPA RO -> @suparockintl_official ('SUPA RO' on the Shark Bar Caribbean Vibes flyer (DMV); stored in socials only; lookup OK)
update public.people set socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'suparockintl_official'), updated_at = now()
 where id = '243cc30c-d921-5eb7-aa41-4a16180d4748' and ig_handle is null and nullif(socials->>'instagram', '') is null;

-- promoter: SplashOff Ent. -> @splashoffentertainment (source list; lookup OK; lookup OK)
update public.people set ig_handle = 'splashoffentertainment', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'splashoffentertainment'), updated_at = now()
 where id = '45ab2e46-1035-52b5-9895-9f9a44f0b199' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'splashoffentertainment' and o.id <> '45ab2e46-1035-52b5-9895-9f9a44f0b199');

-- promoter: SPLASHOFF ENTERTAINMENT -> @splashoffentertainment (same promoter; stored in socials only; lookup OK)
update public.people set socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'splashoffentertainment'), updated_at = now()
 where id = '8d5671d7-007f-5a99-9463-81f053871d7f' and ig_handle is null and nullif(socials->>'instagram', '') is null;

-- promoter: Las Gidi Entertainment -> @lasgidi_ent (source list; lookup OK, Detroit posts; lookup OK)
update public.people set ig_handle = 'lasgidi_ent', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'lasgidi_ent'), updated_at = now()
 where id = '439695f5-b390-5d2a-a832-e3fefa73dc4b' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'lasgidi_ent' and o.id <> '439695f5-b390-5d2a-a832-e3fefa73dc4b');

-- promoter: TokeeYo Henni -> @tokeeyohenni (source list; lookup OK; lookup OK)
update public.people set ig_handle = 'tokeeyohenni', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'tokeeyohenni'), updated_at = now()
 where id = 'a59ae570-34cb-58ad-883e-f0fb01db6a35' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'tokeeyohenni' and o.id <> 'a59ae570-34cb-58ad-883e-f0fb01db6a35');

-- promoter: Tokeyo Henni -> @tokeeyohenni (same promoter; stored in socials only; lookup OK)
update public.people set socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'tokeeyohenni'), updated_at = now()
 where id = 'e181fd0c-29df-511e-8d86-19bc321f7a4e' and ig_handle is null and nullif(socials->>'instagram', '') is null;

-- promoter: AFRO FUSION -> @iamafrofusion (source list; lookup OK; flyer ig_tags; lookup OK)
update public.people set ig_handle = 'iamafrofusion', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'iamafrofusion'), updated_at = now()
 where id = '03d24599-deea-5822-96dc-0d5a7f6f485e' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'iamafrofusion' and o.id <> '03d24599-deea-5822-96dc-0d5a7f6f485e');

-- promoter: CARIBBEAN SOCIETY GR -> @caribbeansocietygr (source list; lookup OK; lookup OK)
update public.people set ig_handle = 'caribbeansocietygr', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'caribbeansocietygr'), updated_at = now()
 where id = '6ba45f0c-c420-5827-a0a4-4020f0db988d' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'caribbeansocietygr' and o.id <> '6ba45f0c-c420-5827-a0a4-4020f0db988d');

-- promoter: BME + HALL ENT -> @hall_ent (source list (BME + Hall Ent); lookup OK, posts 'BME + Hall Ent Presents NYE 2027'; lookup OK)
update public.people set ig_handle = 'hall_ent', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'hall_ent'), updated_at = now()
 where id = '6d87a4cb-9ace-5113-8b66-ac6509cf5515' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'hall_ent' and o.id <> '6d87a4cb-9ace-5113-8b66-ac6509cf5515');

-- promoter: DAVUCCI PRODUCTIONS -> @davucciproductions (source list; lookup OK; lookup OK)
update public.people set ig_handle = 'davucciproductions', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'davucciproductions'), updated_at = now()
 where id = '1d66369e-f9cd-5ddb-9184-0603f6723734' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'davucciproductions' and o.id <> '1d66369e-f9cd-5ddb-9184-0603f6723734');

-- promoter: SANTANA SALAZAR -> @santanasalazarentertainment (source list; lookup OK, posts Alpha Omega; lookup OK)
update public.people set ig_handle = 'santanasalazarentertainment', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'santanasalazarentertainment'), updated_at = now()
 where id = 'eecc2df7-b923-5c9d-92d6-9b14bfc0f891' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'santanasalazarentertainment' and o.id <> 'eecc2df7-b923-5c9d-92d6-9b14bfc0f891');

-- promoter: KIRSH -> @djkirshmusic (source list (KIRSH = DJ Kirsh); stored in socials only; lookup OK)
update public.people set socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'djkirshmusic'), updated_at = now()
 where id = '380b9173-94fd-5814-8ec5-be684119c594' and ig_handle is null and nullif(socials->>'instagram', '') is null;

-- promoter: FRASS -> @dutty__frass (source list (FRASS = Dutty Frass); stored in socials only; lookup OK)
update public.people set socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'dutty__frass'), updated_at = now()
 where id = '4b84b91f-5d56-5b18-b0e8-c34fe3464513' and ig_handle is null and nullif(socials->>'instagram', '') is null;

-- promoter: CCCO -> @cccodetroit (source list; lookup OK, 'CCCO DETROIT'; lookup OK)
update public.people set ig_handle = 'cccodetroit', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'cccodetroit'), updated_at = now()
 where id = '1a206504-4b88-5d2b-83aa-b70aba502445' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'cccodetroit' and o.id <> '1a206504-4b88-5d2b-83aa-b70aba502445');

-- promoter: Caribbean Cultural & Carnival -> @cccodetroit (Caribbean Cultural & Carnival = CCCO; stored in socials only; lookup OK)
update public.people set socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'cccodetroit'), updated_at = now()
 where id = 'e709be7c-743a-5a63-8a0d-239d28b9b95a' and ig_handle is null and nullif(socials->>'instagram', '') is null;

-- promoter: Caribbean Cultural and Carniva -> @cccodetroit (same; stored in socials only; lookup OK)
update public.people set socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'cccodetroit'), updated_at = now()
 where id = '8b643d6e-6df0-5e28-a886-6db0a9b373f2' and ig_handle is null and nullif(socials->>'instagram', '') is null;

-- promoter: Club Caribbean -> @club_caribbean_ (Club Caribbean as promoter; see venue; lookup OK)
update public.people set ig_handle = 'club_caribbean_', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'club_caribbean_'), updated_at = now()
 where id = '7770943c-56ed-57ca-b46f-2659e1c5a0bb' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'club_caribbean_' and o.id <> '7770943c-56ed-57ca-b46f-2659e1c5a0bb');

-- promoter: THE PARK BAR & GRILL -> @theparkbarandgrill (source list; lookup OK, Chicago; lookup OK)
update public.people set ig_handle = 'theparkbarandgrill', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'theparkbarandgrill'), updated_at = now()
 where id = 'aecf20f0-35e3-47cd-b1fc-30a1495fa7e0' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'theparkbarandgrill' and o.id <> 'aecf20f0-35e3-47cd-b1fc-30a1495fa7e0');

-- promoter: NUH APOLOGY Lounge -> @nuhapology (lookup OK; posts Nuh Apology Association dancehall party at Nuh Apology Lounge; lookup OK)
update public.people set ig_handle = 'nuhapology', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'nuhapology'), updated_at = now()
 where id = '96dcbca0-7077-4269-925b-8a795460326a' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'nuhapology' and o.id <> '96dcbca0-7077-4269-925b-8a795460326a');

-- promoter: WILD HARE MUSIC -> @wildharemusic (lookup OK, 'The Wild Hare', posts Wild Hare Jan 15; lookup OK)
update public.people set ig_handle = 'wildharemusic', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'wildharemusic'), updated_at = now()
 where id = 'cc0a6f85-14da-5f9e-8e52-7ffe381e68f0' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'wildharemusic' and o.id <> 'cc0a6f85-14da-5f9e-8e52-7ffe381e68f0');

-- promoter: Kola Lounge -> @kolalounge (source list; lookup OK; lookup OK)
update public.people set ig_handle = 'kolalounge', socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'kolalounge'), updated_at = now()
 where id = '547c3dc8-a9cf-5e59-940a-053f2265c9b2' and ig_handle is null and not exists (select 1 from public.people o where o.ig_handle = 'kolalounge' and o.id <> '547c3dc8-a9cf-5e59-940a-053f2265c9b2');

-- promoter: Kola Presents -> @kolalounge (Kola Presents; stored in socials only; lookup OK)
update public.people set socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'kolalounge'), updated_at = now()
 where id = '58908433-82fe-5508-92ca-1a685bc401c3' and ig_handle is null and nullif(socials->>'instagram', '') is null;

-- venue: Club Tane Bar & Grill -> @clubtanebargrill (already stored; lookup OK)
-- already stored: update public.venues set socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'clubtanebargrill'), updated_at = now()
--  where id = 'dfb789d4-fa78-454f-b7ee-79f988466ff0' and nullif(socials->>'instagram', '') is null;

-- venue: Club Caribbean -> @club_caribbean_ (tagged by Splash Off on a Club Caribbean party post (source list); lookup OK, name 'Club Caribbean'; lookup OK)
update public.venues set socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'club_caribbean_'), updated_at = now()
 where id = 'd3d13fde-151c-53df-87a8-add35da53cbc' and nullif(socials->>'instagram', '') is null;

-- venue: Club Caribbean -> @club_caribbean_ (duplicate Club Caribbean row; lookup OK)
update public.venues set socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'club_caribbean_'), updated_at = now()
 where id = 'e57770c8-604a-4264-a12c-000f092acfb2' and nullif(socials->>'instagram', '') is null;

-- venue: The Office Ultra Lounge -> @theoffice_ultralounge (web result names @theoffice_ultralounge for 20143 Livernois; lookup OK; lookup OK)
update public.venues set socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'theoffice_ultralounge'), updated_at = now()
 where id = 'a59bf8ce-ebc4-527f-8418-a75588b06d2b' and nullif(socials->>'instagram', '') is null;

-- venue: KOLA African Caribbean Lounge -> @kolalounge (source list; lookup OK; lookup OK)
update public.venues set socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'kolalounge'), updated_at = now()
 where id = 'f8e4aa14-0fa0-445a-9eea-66706dd5d3a9' and nullif(socials->>'instagram', '') is null;

-- venue: Kola Lounge -> @kolalounge (duplicate Kola row; lookup OK)
update public.venues set socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'kolalounge'), updated_at = now()
 where id = 'c6de7cc5-557f-512a-9714-3b6c24942899' and nullif(socials->>'instagram', '') is null;

-- venue: The Ayo Place -> @theayoplace (source list; lookup OK; lookup OK)
update public.venues set socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'theayoplace'), updated_at = now()
 where id = 'f3f7bc10-84ec-56b1-8132-8712cd0fe29e' and nullif(socials->>'instagram', '') is null;

-- venue: THE PARK BAR & GRILL -> @theparkbarandgrill (source list; lookup OK, Chicago; lookup OK)
update public.venues set socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'theparkbarandgrill'), updated_at = now()
 where id = 'f24a3a2b-a62b-4f44-9a45-a7a58638679b' and nullif(socials->>'instagram', '') is null;

-- venue: The Wild Hare -> @wildharemusic (lookup OK; lookup OK)
update public.venues set socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'wildharemusic'), updated_at = now()
 where id = 'b6b6a37b-0e50-5348-a8a8-99c9aad768a3' and nullif(socials->>'instagram', '') is null;

-- venue: Le Nocturne Chicago -> @lenocturnechicago (lookup OK, 'Le Nocturne'; lookup OK)
update public.venues set socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'lenocturnechicago'), updated_at = now()
 where id = 'd38f7085-ac51-5368-9007-5c521c234f0f' and nullif(socials->>'instagram', '') is null;

-- venue: Masada -> @masadachicago (lookup OK, 'Masada Nightclub', Chicago house; lookup OK)
update public.venues set socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'masadachicago'), updated_at = now()
 where id = '88847b2e-31ab-5e87-985a-cc30618d7fda' and nullif(socials->>'instagram', '') is null;

-- venue: NUH APOLOGY LOUNGE -> @nuhapology (lookup OK; lookup OK)
update public.venues set socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'nuhapology'), updated_at = now()
 where id = 'e7cf8904-4f1a-458a-9264-3693b800cef1' and nullif(socials->>'instagram', '') is null;

-- venue: NOTO Philadelphia -> @notophl (lookup OK, 'NOTO Philadelphia'; lookup OK)
update public.venues set socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'notophl'), updated_at = now()
 where id = 'cb64cd35-3370-553e-8208-8012882026a8' and nullif(socials->>'instagram', '') is null;

-- venue: VOIX -> @voixphilly (lookup OK, 'VOIX ... Philadelphia'; lookup OK)
update public.venues set socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'voixphilly'), updated_at = now()
 where id = 'f7d016a4-bc52-51f4-827c-ccd399c2b993' and nullif(socials->>'instagram', '') is null;

-- venue: Shark Bar -> @sharkbarwaldorf (lookup OK, 'Shark Bar & SeaFood House'; lookup OK)
update public.venues set socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'sharkbarwaldorf'), updated_at = now()
 where id = '1aefa008-7e5c-5319-bdec-d627b3510538' and nullif(socials->>'instagram', '') is null;

-- venue: Wellsey Tavern -> @wellseytavern (lookup OK, 'Wellsey Tavern' NYE; lookup OK)
update public.venues set socials = coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', 'wellseytavern'), updated_at = now()
 where id = '6adf5f43-6c6d-5a6b-bb48-7106a110c547' and nullif(socials->>'instagram', '') is null;

commit;

-- Check:
-- select name, ig_handle, socials from public.people where ig_handle is not null or socials <> '{}'::jsonb order by name;
-- select name, socials from public.venues where socials <> '{}'::jsonb order by name;
