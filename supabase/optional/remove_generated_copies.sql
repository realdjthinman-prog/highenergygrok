-- Removes every auto-generated copy (past and future) of 4 recurring series. Idempotent (a second run finds nothing to do). Run preview_remove_generated_copies.sql first.
-- WHY: the old site's hourly "recurring events" worker kept topping each series up with 8 future copies. For monthly
-- series with no weekday/ordinal set it repeats the same day-of-month, so the copies land on random weekdays
-- (Afro Plus Dancehall is first Thursdays, but its copies fell on the 2nd: Sat, Tue, Tue, Fri, Sun, Wed, Fri, Mon...).
-- KEPT: each series' original (parent) row, which is already hidden, now also flagged is_discontinued. All real
-- standalone events (e.g. the real Afro Plus Dancehall first Thursdays) are not in a series and are never touched.
-- NOT touched: Tropical Friday (weekly, correct weekday). See tropical_friday_ended.sql, only if it has ended.
-- SAFETY: before a row is deleted, a full copy of it and of every row that points at it (event_people, event_media,
-- flyer_history and any other public table with an event_id column) is saved in public.removed_event_copies,
-- so restore_generated_copies.sql can put everything back. flyer_history is re-pointed to the original row instead of losing its link.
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
   where legacy_id in ('a602b4f7-c275-4c26-8c12-006d32450e98', '4ec69ff4-7100-4d8a-adce-7971017cb6d6', '12c5d699-a4c7-4ea6-ac30-19697ead7188', '4f20196d-f1f8-4a41-95c8-edca770190a2') and is_discontinued is not true;

  for r in
    select e.id::text as id, e.legacy_id, e.recurring_group_id, e.parent_legacy_id
    from (values
  ('a602b4f7-c275-4c26-8c12-006d32450e98', 'cd952ebc-efa5-46d2-a078-ec429ca44673', 'Afro Plus Dancehall (monthly)'),
  ('4ec69ff4-7100-4d8a-adce-7971017cb6d6', 'bb895ec6-23a6-40ae-b360-843b722dea41', 'UUID-titled "9d2d78e0 6564 ..." (monthly)'),
  ('12c5d699-a4c7-4ea6-ac30-19697ead7188', '513469fe-f30c-4909-8ad6-8c34dbec91ce', '"img 1845" (monthly)'),
  ('4f20196d-f1f8-4a41-95c8-edca770190a2', '869e0697-e2c4-4eb7-acb8-743508a242a3', 'UUID-titled "2e9ab6c4 f768 ..." (weekly)')
    ) s(parent_legacy_id, group_id, label)
    join public.events e on e.parent_legacy_id = s.parent_legacy_id and e.recurring_group_id = s.group_id
     and e.legacy_id is distinct from s.parent_legacy_id
    where true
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

select 'done. archived copies of these series: ' || (select count(*) from public.removed_event_copies where parent_legacy_id in ('a602b4f7-c275-4c26-8c12-006d32450e98', '4ec69ff4-7100-4d8a-adce-7971017cb6d6', '12c5d699-a4c7-4ea6-ac30-19697ead7188', '4f20196d-f1f8-4a41-95c8-edca770190a2'))
  || '. originals flagged discontinued: ' || (select count(*) from public.events where legacy_id in ('a602b4f7-c275-4c26-8c12-006d32450e98', '4ec69ff4-7100-4d8a-adce-7971017cb6d6', '12c5d699-a4c7-4ea6-ac30-19697ead7188', '4f20196d-f1f8-4a41-95c8-edca770190a2') and is_discontinued)
  || '. copies still in public.events: ' || (select count(*) from public.events e where e.parent_legacy_id in ('a602b4f7-c275-4c26-8c12-006d32450e98', '4ec69ff4-7100-4d8a-adce-7971017cb6d6', '12c5d699-a4c7-4ea6-ac30-19697ead7188', '4f20196d-f1f8-4a41-95c8-edca770190a2') and e.legacy_id not in ('a602b4f7-c275-4c26-8c12-006d32450e98', '4ec69ff4-7100-4d8a-adce-7971017cb6d6', '12c5d699-a4c7-4ea6-ac30-19697ead7188', '4f20196d-f1f8-4a41-95c8-edca770190a2') and true) || ' (expect 0)' as result;
