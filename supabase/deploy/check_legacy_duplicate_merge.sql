-- Read only (counts the latest run of the merge only, so a re-run does not add to it). After the merge: how many copies are merged, that none still shows in the feed or keeps links, and what the redirect says.
select
  (select count(*) from he_private.event_merges where undone_at is null) as merged_copies,
  (select count(*) from he_private.event_merges m join public.events e on e.id = m.merged_id where m.undone_at is null and not coalesce(e.is_hidden, false)) as copies_still_visible,
  (select count(*) from he_private.event_merges m join public.event_people p on p.event_id = m.merged_id where m.undone_at is null) as copies_with_lineup_left,
  (select count(*) from he_private.event_merges m where m.undone_at is null and public.resolve_event_id(m.merged_id) = m.keeper_id) as redirects_ok,
  (select count(*) from he_private.event_merge_runs where id > coalesce((select max(id) from he_private.event_merge_runs where label = '--start--'), 0) and (result like 'FAILED%' or result like 'skipped%')) as groups_skipped_or_failed,
  (select count(*) from he_private.event_merges m join public.events e on e.id = m.keeper_id where m.undone_at is null and m.filled ? 'start_time' and e.start_time is not null) as keepers_that_should_have_no_start_but_still_do;
select label, result from he_private.event_merge_runs where id > coalesce((select max(id) from he_private.event_merge_runs where label = '--start--'), 0) and (result like 'FAILED%' or result like 'skipped%') order by id;
