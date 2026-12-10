-- Data fix 2026-12-09: merge the three Mixology people records into "Mixology Sound" (user: "those mixology are all the same").
--   keeper  9f63f22e-23c8-577c-ad43-d29e46470c54  Mixology Sound   (sound_system)
--   dup     866271a5-4d5d-5ab3-9d8c-1cc0e4ba4a7d  DJ Mixology      (dj)
--   dup     f56ae45a-3bfd-554c-9d47-98a44f56e7da  MIXOLOGY SOUNDS  (sound_system)
-- No people-merge RPC exists in the app (checked pg_proc), so this is one guarded transaction.
-- Before-state backup: mixology_merge_backup_before.json (same folder). Undo: mixology_people_merge_undo.sql.
do $$
declare
  keeper uuid := '9f63f22e-23c8-577c-ad43-d29e46470c54';
  dups   uuid[] := array['866271a5-4d5d-5ab3-9d8c-1cc0e4ba4a7d','f56ae45a-3bfd-554c-9d47-98a44f56e7da']::uuid[];
  n int; before_people jsonb; before_ep jsonb;
begin
  -- guards
  if (select count(*) from public.people where id = keeper and name = 'Mixology Sound') <> 1 then raise exception 'keeper missing'; end if;
  if (select count(*) from public.people where id = any(dups)) <> 2 then raise exception 'duplicates missing (already merged?)'; end if;
  if (select count(*) from public.people where name ilike '%mixology%') <> 3 then raise exception 'unexpected number of Mixology people'; end if;
  if exists (select 1 from public.people where id = any(dups) and auth_user_id is not null) then raise exception 'a duplicate is linked to a user account'; end if;
  if (select count(*) from public.event_people where person_id = keeper) <> 25
     or (select count(*) from public.event_people where person_id = dups[1]) <> 7
     or (select count(*) from public.event_people where person_id = dups[2]) <> 1 then raise exception 'event_people counts changed since review'; end if;

  select jsonb_agg(to_jsonb(p)) into before_people from public.people p where p.id = keeper or p.id = any(dups);
  select jsonb_agg(to_jsonb(ep)) into before_ep from public.event_people ep where ep.person_id = keeper or ep.person_id = any(dups);

  -- 1) event_people: where the same event already credits the keeper with the same role, keep the keeper row
  --    (give it the better billing_order) and drop the duplicate row.
  update public.event_people k set billing_order = d.billing_order
    from public.event_people d
   where d.person_id = any(dups) and k.person_id = keeper and k.event_id = d.event_id and k.role = d.role
     and d.billing_order is not null and (k.billing_order is null or d.billing_order < k.billing_order);
  delete from public.event_people d
   where d.person_id = any(dups)
     and exists (select 1 from public.event_people k where k.person_id = keeper and k.event_id = d.event_id and k.role = d.role);
  get diagnostics n = row_count; raise notice 'event_people duplicate rows removed: %', n;

  -- 2) event_people: repoint the rest
  update public.event_people set person_id = keeper where person_id = any(dups);
  get diagnostics n = row_count; raise notice 'event_people repointed: %', n;

  -- 3) event_ideas lineups (order kept, duplicates inside one lineup collapsed) and stored pattern snapshots
  update public.event_ideas i set lineup = (
    select array_agg(x order by o) from (
      select case when l.x = any(dups) then keeper else l.x end x, min(l.o) o
        from unnest(i.lineup) with ordinality l(x, o) group by 1) q)
   where i.lineup && dups;
  get diagnostics n = row_count; raise notice 'event_ideas lineups repointed: %', n;
  update public.event_ideas set inputs = replace(replace(inputs::text, dups[1]::text, keeper::text), dups[2]::text, keeper::text)::jsonb
   where inputs::text like '%' || dups[1] || '%' or inputs::text like '%' || dups[2] || '%';
  get diagnostics n = row_count; raise notice 'event_ideas inputs repointed: %', n;

  -- 4) flyer extraction snapshots (event_media.extracted.people[].person_id)
  update public.event_media set extracted = replace(replace(extracted::text, dups[1]::text, keeper::text), dups[2]::text, keeper::text)::jsonb
   where extracted::text like '%' || dups[1] || '%' or extracted::text like '%' || dups[2] || '%';
  get diagnostics n = row_count; raise notice 'event_media extracted repointed: %', n;

  -- 5) legacy import map (no rows at review time, kept for safety)
  update legacy.map_people set person_id = keeper where person_id = any(dups);
  get diagnostics n = row_count; raise notice 'legacy.map_people repointed: %', n;

  -- 6) keeper: aliases + legacy ids from the duplicates; fill blank profile fields from them
  update public.people k set
    aliases = (select array_agg(a order by a) from (
                 select distinct a from unnest(k.aliases || array['DJ Mixology', 'MIXOLOGY SOUNDS']
                   || (select coalesce(array_agg(x), '{}') from public.people d, unnest(d.aliases) x where d.id = any(dups))) a
                 where lower(btrim(a)) <> lower(k.name)) s),
    legacy_user_ids = (select array_agg(distinct x order by x) from unnest(k.legacy_user_ids
                   || (select coalesce(array_agg(y), '{}') from public.people d, unnest(d.legacy_user_ids || array[d.legacy_user_id]) y where d.id = any(dups))) x where x is not null),
    ig_handle = coalesce(k.ig_handle, (select d.ig_handle from public.people d where d.id = any(dups) and d.ig_handle is not null limit 1)),
    image_url = coalesce(k.image_url, (select d.image_url from public.people d where d.id = any(dups) and d.image_url is not null limit 1)),
    bio       = coalesce(k.bio, (select d.bio from public.people d where d.id = any(dups) and d.bio is not null limit 1)),
    socials   = (select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) from (
                   select distinct on (key) key, value from (
                     select 0 pri, e.key, e.value from jsonb_each(k.socials) e
                     union all
                     select 1, e.key, e.value from public.people d, jsonb_each(d.socials) e where d.id = any(dups)) z
                   order by key, pri) s),
    roles     = (select array_agg(distinct r order by r) from unnest(k.roles || (select coalesce(array_agg(y), '{}') from public.people d, unnest(d.roles) y where d.id = any(dups))) r)
   where k.id = keeper;

  -- 7) remove the duplicates (people has no retired / merged_into column; the app treats a deleted person as omitted)
  delete from public.people where id = any(dups);
  get diagnostics n = row_count; raise notice 'duplicate people deleted: %', n;

  if (select count(*) from public.event_people where person_id = keeper) <> 29 then raise exception 'expected 29 lineup rows for keeper'; end if;

  insert into public.admin_audit_log (actor, actor_kind, action, event_id, before, after, reason)
  values (null, 'sql', 'merge_people', null,
          jsonb_build_object('people', before_people, 'event_people', before_ep),
          jsonb_build_object('keeper', (select to_jsonb(p) from public.people p where p.id = keeper),
                             'event_people', (select jsonb_agg(to_jsonb(ep)) from public.event_people ep where ep.person_id = keeper)),
          'Mixology duplicates merged into Mixology Sound (user: those mixology are all the same)');
end $$;
