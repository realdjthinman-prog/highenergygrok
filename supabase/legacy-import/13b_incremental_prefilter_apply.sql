-- INCREMENTAL IMPORT, Step B: APPLY THE FILTER TO THE STAGING ROWS (not to public.events). Idempotent. Run 13_incremental_plan_preview.sql first.
-- Removes from legacy.raw the events that must NOT be loaded (previously_removed, worker_copy, seed_parent_junk, collision) together
-- with their staged genres/media, and writes each one to legacy.skipped_events with the reason. Rows 'already_imported' stay (15 skips them).
-- After this, 14 / 15 / 16 / 17 run unchanged and only ever see real new events.
-- 13b itself inserts no public.events rows. 15 (and 16/17) set he.importing=on in their own transactions
-- so they stay compatible with series auto-detect (B) if that migration has already been applied; B is not required.
do $$
declare v_batch text := 'incr-' || to_char(now() at time zone 'America/Detroit', 'YYYYMMDD"T"HH24MISS'); n int;
begin
  insert into legacy.skipped_events (batch_id, legacy_id, title, event_date, reason, detail, flyer)
  select v_batch, p.legacy_id, p.title, p.event_date, p.plan, p.reason, r.data->>'flyer_url'
    from legacy.incremental_plan() p join legacy.raw r on r.tbl = 'events' and r.data->>'id' = p.legacy_id
   where p.plan in ('previously_removed', 'worker_copy', 'seed_parent_junk', 'collision');
  get diagnostics n = row_count;
  delete from legacy.raw r using legacy.incremental_plan() p
   where r.tbl in ('events') and r.data->>'id' = p.legacy_id and p.plan in ('previously_removed', 'worker_copy', 'seed_parent_junk', 'collision');
  delete from legacy.raw r using legacy.incremental_plan() p
   where r.tbl in ('event_media', 'extra_event_genres') and r.data->>'event_id' = p.legacy_id and p.plan in ('previously_removed', 'worker_copy', 'seed_parent_junk', 'collision');
  raise notice 'skipped % staged events (batch %)', n, v_batch;
end $$;
select 'staged events left: ' || (select count(*) from legacy.raw where tbl = 'events')
  || '. to load now: ' || (select count(*) from legacy.incremental_plan() where plan in ('load', 'load_flagged'))
  || '. already live: ' || (select count(*) from legacy.incremental_plan() where plan = 'already_imported')
  || '. skipped ever (legacy.skipped_events): ' || (select count(*) from legacy.skipped_events) as result;
