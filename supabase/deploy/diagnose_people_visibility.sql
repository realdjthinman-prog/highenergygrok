-- READ ONLY. "Why don't the migrated entertainers / promoters show on the live site?"  One result table (section | check | value | expected | if not).
-- Paste in Supabase > SQL Editor > Run. Nothing is changed. Values marked EXPECTED are from the live database on 2026-12-05 (19:30 America/Detroit).
--
-- Suspect key:  (a) RLS / grants block the public (anon) read        -> sections 4 and 5
--               (b) the paste2 duplicate merge lost lineup rows      -> sections 2, 3 and 7
--               (c) the UI does not show people                      -> sections 1 and 8 say the DATA is there, so look at the app
--               (d) something else (seed went elsewhere, role names) -> sections 1 and 6
with
ev as (select * from public.events),
vis as (select * from ev where coalesce(is_hidden, false) = false and coalesce(is_discontinued, false) = false and main_page_status = 'approved' and removed_at is null),
ep as (select * from public.event_people),
merges as (select case when to_regclass('he_private.event_merges') is not null then
             (xpath('/row/c/text()', query_to_xml('select count(*) c from he_private.event_merges where undone_at is null', false, true, '')))[1]::text end as n),
dropped as (select case when to_regclass('he_private.event_merges') is not null then
             (xpath('/row/c/text()', query_to_xml($q$select count(*) c from he_private.event_merges m, jsonb_array_elements(coalesce(m.moved->'dropped', '[]')) d where d->>'t' = 'event_people'$q$, false, true, '')))[1]::text end as n)
select * from (
  -- 1. COUNTS ---------------------------------------------------------------------------------------------------------------------
  select 1 as o, '1 counts' as section, 'people' as chk, (select count(*) from public.people)::text as value, '451' as expected, 'fewer: the seed did not all load (suspect d); 0: seed went to another project/schema' as if_not
  union all select 2, '1 counts', 'venues', (select count(*) from public.venues)::text, '45', 'same as above'
  union all select 3, '1 counts', 'event_people (all)', (select count(*) from ep)::text, '1259 (seed had 2017: see section 7 for why)', '0: nothing linked (suspect d); 2017: nothing merged or removed'
  union all select 4, '1 counts', 'event_people confirmed, role entertainer/promoter (what the card reads)', (select count(*) from ep where role in ('entertainer','promoter') and status = 'confirmed')::text, '1213', 'a lot lower than the line above: status/role mismatch (suspect d)'
  union all select 5, '1 counts', 'events', (select count(*) from ev)::text, '301', ''
  union all select 6, '1 counts', 'visible events (what the feed shows)', (select count(*) from vis)::text, '253', ''
  -- 2. ORPHANS --------------------------------------------------------------------------------------------------------------------
  union all select 10, '2 orphans', 'event_people whose event is missing or has no event_id', (select count(*) from ep where event_id is null or not exists (select 1 from ev where ev.id = ep.event_id))::text, '0', '>0 and many: the merge or a delete orphaned lineups (suspect b), or the relink step never ran'
  union all select 11, '2 orphans', 'event_people whose person is missing', (select count(*) from ep where not exists (select 1 from public.people p where p.id = ep.person_id))::text, '0', '>0: people were deleted (the FK normally prevents it)'
  -- 3. EVENTS WITHOUT A LINEUP ----------------------------------------------------------------------------------------------------
  union all select 20, '3 no lineup', 'visible events with no event_people row', (select count(*) from vis where not exists (select 1 from ep where ep.event_id = vis.id))::text, '51 (47 of them have no performers/promoter text either: the old site had no lineup for them)', 'many that DO have text (next line): lineups were lost (suspect b)'
  union all select 21, '3 no lineup', '... of those, with performers or promoter text', (select count(*) from vis where not exists (select 1 from ep where ep.event_id = vis.id) and (nullif(btrim(performers), '') is not null or nullif(btrim(promoter), '') is not null))::text, '4 or fewer (the card falls back to that text)', ''
  union all select 22, '3 no lineup', 'visible events WITH a lineup (card shows chips / "Presented by")', (select count(distinct vis.id) from vis join ep on ep.event_id = vis.id and ep.status = 'confirmed' and ep.role in ('entertainer','promoter'))::text, '202', 'much lower: suspect b or d'
  -- 4. RLS ------------------------------------------------------------------------------------------------------------------------
  union all select 30 + row_number() over (order by c.relname), '4 rls', 'RLS enabled on public.' || c.relname, c.relrowsecurity::text, 'true', 'false: not a blocker for reads (it exposes everything incl. writes if grants exist): run 20261211000000_people_public_read.sql'
    from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname in ('people','venues','event_people')
  union all select 40 + row_number() over (order by p.tablename, p.policyname), '4 rls', 'policy ' || p.tablename || '.' || p.policyname, p.cmd || ' to ' || array_to_string(p.roles, ',') || ' using ' || coalesce(p.qual, 'true'), 'one SELECT policy per table (people_read, venues_read, event_people_read) that includes anon', 'NO select policy for a table (or only for authenticated): anon gets 0 rows with no error  <- suspect (a); run 20261211000000_people_public_read.sql'
    from pg_policies p where p.schemaname = 'public' and p.tablename in ('people','venues','event_people')
  -- 5. GRANTS ---------------------------------------------------------------------------------------------------------------------
  union all select 60, '5 grants', 'anon can SELECT event_people', has_table_privilege('anon', 'public.event_people', 'select')::text, 'true', 'false: PostgREST answers 401 "permission denied" and the card falls back to text  <- suspect (a)'
  union all select 61, '5 grants', 'anon can SELECT people.name', has_column_privilege('anon', 'public.people', 'name', 'select')::text, 'true', 'false: same'
  union all select 62, '5 grants', 'anon can SELECT venues', has_table_privilege('anon', 'public.venues', 'select')::text, 'true', 'false: same'
  union all select 63, '5 grants', 'authenticated can SELECT event_people / people.name', (has_table_privilege('authenticated', 'public.event_people', 'select') and has_column_privilege('authenticated', 'public.people', 'name', 'select'))::text, 'true', 'false: signed-in users lose names'
  union all select 64, '5 grants', 'anon can read people.auth_user_id (private)', has_column_privilege('anon', 'public.people', 'auth_user_id', 'select')::text, 'false AFTER 20261211000000_people_public_read.sql (true before it)', 'true: private column readable by the public key'
  union all select 65, '5 grants', 'anon can INSERT / UPDATE / DELETE event_people', (has_table_privilege('anon', 'public.event_people', 'insert') or has_table_privilege('anon', 'public.event_people', 'update') or has_table_privilege('anon', 'public.event_people', 'delete'))::text, 'false AFTER the migration (RLS blocks it anyway before)', 'true: tighten with the migration'
  -- 6. ROLE / STATUS VALUES -------------------------------------------------------------------------------------------------------
  union all select 70 + row_number() over (order by role, status), '6 roles', 'event_people role=' || coalesce(role, 'null') || ' status=' || coalesce(status, 'null'), count(*)::text, 'entertainer/confirmed 846, promoter/confirmed 367, host/confirmed 28, sponsor/confirmed 18 (the card reads entertainer + promoter only)', 'roles like performer / artist / dj, or a status other than confirmed, mean the card query matches nothing (suspect d)'
    from ep group by role, status
  -- 7. PASTE2 DUPLICATE MERGE -----------------------------------------------------------------------------------------------------
  union all select 90, '7 paste2', 'copies merged (he_private.event_merges, not undone)', coalesce((select n from merges), 'not installed'), '35', '0 / not installed: paste2 never ran, so it cannot be the cause'
  union all select 91, '7 paste2', 'lineup rows dropped because the keeper already had the same person + role', coalesce((select n from dropped), 'n/a'), '180 (only exact duplicates are dropped: nothing is lost)', 'rows that are NOT duplicates cannot be dropped; compare with section 2'
  union all select 92, '7 paste2', 'hidden events that still own lineup rows', (select count(distinct ep.event_id) from ep join ev on ev.id = ep.event_id where coalesce(ev.is_hidden, false))::text, '8 (hidden old events that were never merged; harmless)', 'many: merged copies kept their lineup instead of handing it to the keeper'
  union all select 93, '7 paste2', 'rows in the 2017-row seed that are not here', (2017 - (select count(*) from ep))::text, '758 = 578 (their 116 events were auto-generated series copies the user chose not to keep) + 180 (exact duplicates, line above)', 'a different number: lineups were lost somewhere else'
  -- 8. NAMES ----------------------------------------------------------------------------------------------------------------------
  union all select 100, '8 names', 'placeholder people ("Unnamed promoter ...") used in lineups', (select count(*) from ep join public.people p on p.id = ep.person_id where p.name ~* '^unnamed (promoter|entertainer|host|sponsor)')::text, '52 rows (the card now hides them)', ''
) x order by o;
