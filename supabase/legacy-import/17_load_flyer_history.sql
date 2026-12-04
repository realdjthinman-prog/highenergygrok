-- Optional: import legacy flyer_history (replaced flyers) after 15_load_legacy_events.sql.
-- Idempotent. Does NOT delete anything.
-- Important finding (probed 2026-12-03, America/Detroit, then re-checked after normalization):
--   raw stored URLs: 3 worked, 21 failed (20 were dead *.replit.dev hosts, 1 had a doubled /objects//objects/ path).
--   after legacy.normalize_flyer_url (same rewrite used for events.flyer_url): all 24 return HTTP 200 from highenergy.app.
--   So do NOT drop these rows as "dead links". Normalize them and keep them.
-- 17 of 24 point at event ids that are not in this backup (orphans); those are stored with event_id null
-- and import_notes = {event_not_in_dump}. The 7 that match an imported event get event_id filled.
begin;
select set_config('he.importing', 'on', true), set_config('he.series_auto', 'off', true);
set local search_path = public, extensions;

do $$
begin
  if to_regclass('public.flyer_history') is null then
    raise exception 'public.flyer_history does not exist; run supabase/migrations/20261204000000_flyer_history.sql first';
  end if;
end $$;

insert into public.flyer_history (legacy_id, event_id, url, original_url, url_flags, archived_at, archived_by, import_notes)
select 'flyer_history:' || coalesce(legacy.pick(r.data, array['id']), r.row_no::text),
       e.id,
       coalesce(legacy.normalize_flyer_url(legacy.pick(r.data, array['flyer_url','url','image_url'])),
                legacy.pick(r.data, array['flyer_url','url','image_url'])),
       legacy.pick(r.data, array['flyer_url','url','image_url']),
       coalesce(legacy.flyer_url_flags(legacy.pick(r.data, array['flyer_url','url','image_url'])), '{}'),
       legacy.to_ts(legacy.pick(r.data, array['archived_at','created_at'])),
       legacy.pick(r.data, array['archived_by_user_id','archived_by','user_id']),
       case when e.id is null then array['event_not_in_dump'] else '{}'::text[] end
  from legacy.raw r
  left join public.events e
    on e.legacy_id = legacy.pick(r.data, array['event_id','eventid'])
 where r.tbl in ('flyer_history','extra_flyer_history')
on conflict (legacy_id) do nothing;

commit;

select count(*) as flyer_history_rows,
       count(*) filter (where event_id is not null) as linked_to_an_event,
       count(*) filter (where event_id is null) as event_not_in_dump,
       count(*) filter (where url like 'https://highenergy.app/%') as normalized_to_old_site,
       count(*) filter (where 'dev_host' = any (url_flags) or 'doubled_path' = any (url_flags)) as raw_url_needed_rewrite
  from public.flyer_history;
