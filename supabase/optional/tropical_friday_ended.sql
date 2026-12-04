-- Removes the FUTURE Tropical Friday dates (from tomorrow, Detroit time). Idempotent (a second run finds nothing to do). Run preview_tropical_friday_ended.sql first.
-- Only run this if Tropical Friday is NOT still a running weekly party. If it is still running, run nothing:
-- its dates are on the correct weekday (Fridays) and the feed already shows it as one card.
-- KEPT: the original parent row (hidden; now flagged is_discontinued so the old site cannot regenerate it) and every
-- past Tropical Friday date (history). Tonight's row stays until it is over.
-- SAFETY: before a row is deleted, a full copy of it and of every row that points at it (event_people, event_media,
-- flyer_history and any other public table with an event_id column) is saved in public.removed_event_copies,
-- so restore_tropical_friday.sql can put everything back. flyer_history is re-pointed to the original row instead of losing its link.
-- If the live database has some other table with a FOREIGN KEY to events, its rows are archived and removed with the copy.
-- Do NOT re-run the legacy loader (15_load_legacy_events.sql) afterwards: it would re-insert these copies.
create table if not exists public.removed_event_copies (
  event_id        text primary key,
  legacy_id       text,
  group_id        text,
  parent_legacy_id text,
  removed_at      timestamptz not null default now(),
  event           jsonb not null,
  refs            jsonb not null default '{}'::jsonb   -- { "table": [rows that pointed at the event] }
);
alter table public.removed_event_copies enable row level security;
revoke all on public.removed_event_copies from anon, authenticated;

do $$
declare
  r record; t record; v_refs jsonb; v_rows jsonb; v_parent_id text; n int := 0;
begin
  -- the original (parent) rows: flag discontinued so no generator can top the series up again; never un-hide anything
  update public.events set is_discontinued = true
   where legacy_id in ('47fa2bb6-b2d0-4939-a02f-1e0405d017b1') and is_discontinued is not true;

  for r in
    select e.id::text as id, e.legacy_id, e.recurring_group_id, e.parent_legacy_id
    from (values
  ('47fa2bb6-b2d0-4939-a02f-1e0405d017b1', '223622b5-e911-4c06-bc26-e1825af8b00c', 'Tropical Friday (weekly, Fridays 22:00)')
    ) s(parent_legacy_id, group_id, label)
    join public.events e on e.parent_legacy_id = s.parent_legacy_id and e.recurring_group_id = s.group_id
     and e.legacy_id is distinct from s.parent_legacy_id
    where (e.event_date at time zone 'UTC')::date > (timezone('America/Detroit', now()))::date
  loop
    v_refs := '{}'::jsonb;
    for t in
      select distinct c.relname::text as tbl, a.attname::text as col
      from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and a.attname = 'event_id' and not a.attisdropped
        and c.relname not in ('events', 'removed_event_copies')
      union
      select c.relname::text, a.attname::text
      from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
      where k.contype = 'f' and k.confrelid = 'public.events'::regclass and array_length(k.conkey, 1) = 1
        and n.nspname = 'public' and c.relname not in ('events', 'removed_event_copies')
    loop
      execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from public.%I x where x.%I::text = $1', t.tbl, t.col)
        into v_rows using r.id;
      if jsonb_array_length(v_rows) > 0 then v_refs := v_refs || jsonb_build_object(t.tbl, v_rows); end if;
    end loop;

    insert into public.removed_event_copies (event_id, legacy_id, group_id, parent_legacy_id, event, refs)
    select e.id::text, e.legacy_id, e.recurring_group_id, e.parent_legacy_id, to_jsonb(e), v_refs
    from public.events e where e.id::text = r.id
    on conflict (event_id) do nothing;

    -- flyer history keeps its link: move it to the original row
    select p.id::text into v_parent_id from public.events p where p.legacy_id = r.parent_legacy_id;
    for t in
      select distinct c.relname::text as tbl, a.attname::text as col
      from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and a.attname = 'event_id' and not a.attisdropped and c.relname = 'flyer_history'
    loop
      if v_parent_id is not null then
        execute format('update public.%I set %I = $1::%s where %I::text = $2', t.tbl, t.col,
                       (select format_type(atttypid, atttypmod) from pg_attribute where attrelid = 'public.events'::regclass and attname = 'id'), t.col)
          using v_parent_id, r.id;
      end if;
    end loop;

    -- every other row that pointed at the copy (already archived above)
    for t in select key as tbl from jsonb_each(v_refs) where key <> 'flyer_history' loop
      execute format('delete from public.%I where event_id::text = $1', t.tbl) using r.id;
    end loop;

    delete from public.events where id::text = r.id;
    n := n + 1;
  end loop;
  raise notice 'removed % rows', n;
end $$;

select 'done. archived copies of these series: ' || (select count(*) from public.removed_event_copies where parent_legacy_id in ('47fa2bb6-b2d0-4939-a02f-1e0405d017b1'))
  || '. originals flagged discontinued: ' || (select count(*) from public.events where legacy_id in ('47fa2bb6-b2d0-4939-a02f-1e0405d017b1') and is_discontinued)
  || '. copies still in public.events: ' || (select count(*) from public.events e where e.parent_legacy_id in ('47fa2bb6-b2d0-4939-a02f-1e0405d017b1') and e.legacy_id not in ('47fa2bb6-b2d0-4939-a02f-1e0405d017b1') and (e.event_date at time zone 'UTC')::date > (timezone('America/Detroit', now()))::date) || ' (expect 0)' as result;
