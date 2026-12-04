-- UNDO for remove_generated_copies.sql: puts every archived copy / seed parent (and the rows that pointed at them) back, then empties
-- the archive of those reasons. The 2022-09-01 'AFRO + DANCE HALL' row is not archived; its old group id is in its import_notes
-- (was_series_seed_parent:<group id>) if you ever want to re-link it.
do $$
declare r record; k record; n int := 0;
begin
  for r in select * from public.removed_event_copies where reason in ('worker_generated_copy', 'seed_parent_junk_title') order by removed_at loop
    insert into public.events select * from jsonb_populate_record(null::public.events, r.event) on conflict do nothing;
    for k in select key as tbl, value as rows from jsonb_each(r.refs) loop
      if k.tbl = 'flyer_history' then
        execute 'update public.flyer_history f set event_id = x.event_id from jsonb_populate_recordset(null::public.flyer_history, $1) x where f.id = x.id' using k.rows;
      else
        execute format('insert into public.%I select * from jsonb_populate_recordset(null::public.%I, $1) on conflict do nothing', k.tbl, k.tbl) using k.rows;
      end if;
    end loop;
    delete from public.removed_event_copies where event_id = r.event_id;
    n := n + 1;
  end loop;
  raise notice 'restored % rows', n;
end $$;
select 'restored. copies back in public.events: ' || (select count(*) from public.events where parent_legacy_id in ('a602b4f7-c275-4c26-8c12-006d32450e98', '4ec69ff4-7100-4d8a-adce-7971017cb6d6', '12c5d699-a4c7-4ea6-ac30-19697ead7188', '4f20196d-f1f8-4a41-95c8-edca770190a2', '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', '219bba3c-6bb3-4c2f-b829-477fec4ad1bc')) as result;
