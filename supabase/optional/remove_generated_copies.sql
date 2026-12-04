-- WHY: the old site's hourly "recurring events" worker kept topping each series up with 8 future copies (and for monthly
-- series with no weekday/ordinal it repeats the same day-of-month, so the copies land on random weekdays). The user's rule:
-- an auto-generated series is never kept. These 6 groups were verified from the backup: every copy has parent_event_id set,
-- was created by the worker (created_at climbing from 2026-05-05) and reuses its parent's single flyer.
-- REMOVED: every copy (past and future), and the 5 hidden seed parents (file-name / duplicate titles).
-- KEPT: all standalone events (the real Afro Plus Dancehall nights, Tracey's birthday ...), and the 2022-09-01 'AFRO + DANCE HALL'
--       row (Thursday, parent_event_id empty, the original first night): it becomes a normal standalone event (not hidden, not recurring).
-- GUARD: a copy whose flyer file differs from its parent's flyer is treated as a real night: it is KEPT and listed as 'flagged'.
-- Idempotent: a second run finds nothing to do. Run preview_remove_generated_copies.sql first. Run this BEFORE importing any new backup.
-- SAFETY: before a row is deleted, a full copy of it and of every row that points at it (event_people, event_media, flyer_history and
-- any other public table with an event_id column) is saved in public.removed_event_copies with a reason and a batch id, so
-- restore_generated_copies.sql can put everything back. flyer_history rows keep their record; their event link is cleared.
create table if not exists public.removed_event_copies (
  event_id         text primary key,
  legacy_id        text,
  group_id         text,
  parent_legacy_id text,
  removed_at       timestamptz not null default now(),
  event            jsonb not null,
  refs             jsonb not null default '{}'::jsonb   -- { "table": [rows that pointed at the event] }
);
alter table public.removed_event_copies add column if not exists reason   text;
alter table public.removed_event_copies add column if not exists batch_id text;
alter table public.removed_event_copies enable row level security;
revoke all on public.removed_event_copies from anon, authenticated;

do $$
declare
  r record; t record; v_refs jsonb; v_rows jsonb; n int := 0; flagged int := 0;
  v_batch text := 'gen-copies-' || to_char(now() at time zone 'America/Detroit', 'YYYYMMDD"T"HH24MISS');
begin
  -- the 2022-09-01 original of the AFRO + DANCE HALL group: becomes a normal standalone event (no archive, it stays)
  update public.events set is_recurring = false, recurring_frequency = null, recurring_day_of_week = null,
         recurring_monthly_ordinal = null, recurrence_end_date = null, is_hidden = false,
         import_notes = array_append(coalesce(import_notes, '{}'::text[]), 'was_series_seed_parent:' || recurring_group_id),
         recurring_group_id = null
   where legacy_id = '219bba3c-6bb3-4c2f-b829-477fec4ad1bc' and recurring_group_id is not null;

  for r in
    select e.id::text as id, e.parent_legacy_id, x.reason, x.flagged
    from (
      select e.id, 'worker_generated_copy' as reason,
             (regexp_replace(lower(regexp_replace(coalesce(e.flyer_url, ''), '^.*/', '')), '^[0-9]{10,}-', '') is distinct from regexp_replace(lower(regexp_replace(coalesce(p.flyer_url, ar.f, ''), '^.*/', '')), '^[0-9]{10,}-', '')
              and coalesce(p.flyer_url, ar.f, '') <> '') as flagged
        from (values
  ('a602b4f7-c275-4c26-8c12-006d32450e98', 'cd952ebc-efa5-46d2-a078-ec429ca44673', 'Afro Plus Dancehall (monthly copies on the 2nd)', true),
  ('4ec69ff4-7100-4d8a-adce-7971017cb6d6', 'bb895ec6-23a6-40ae-b360-843b722dea41', '"9d2d78e0 6564 ..." file-name title (monthly)', true),
  ('12c5d699-a4c7-4ea6-ac30-19697ead7188', '513469fe-f30c-4909-8ad6-8c34dbec91ce', '"img 1845" (monthly)', true),
  ('4f20196d-f1f8-4a41-95c8-edca770190a2', '869e0697-e2c4-4eb7-acb8-743508a242a3', '"2e9ab6c4 f768 ..." file-name title (weekly)', true),
  ('47fa2bb6-b2d0-4939-a02f-1e0405d017b1', '223622b5-e911-4c06-bc26-e1825af8b00c', 'Tropical Friday (weekly)', true),
  ('219bba3c-6bb3-4c2f-b829-477fec4ad1bc', '214afb54-0350-4960-a343-c330cb402a84', 'AFRO + DANCE HALL (weekly) - the 2022-09-01 row is KEPT as a standalone event', false)
        ) s(parent_legacy_id, group_id, label, remove_parent)
        join public.events e on e.parent_legacy_id = s.parent_legacy_id and e.recurring_group_id = s.group_id and e.legacy_id is distinct from s.parent_legacy_id
        left join public.events p on p.legacy_id = s.parent_legacy_id
        left join lateral (select a.event->>'flyer_url' as f from public.removed_event_copies a where a.legacy_id = s.parent_legacy_id limit 1) ar on true
      union all
      select p.id, 'seed_parent_junk_title', false
        from (values
  ('a602b4f7-c275-4c26-8c12-006d32450e98', 'cd952ebc-efa5-46d2-a078-ec429ca44673', 'Afro Plus Dancehall (monthly copies on the 2nd)', true),
  ('4ec69ff4-7100-4d8a-adce-7971017cb6d6', 'bb895ec6-23a6-40ae-b360-843b722dea41', '"9d2d78e0 6564 ..." file-name title (monthly)', true),
  ('12c5d699-a4c7-4ea6-ac30-19697ead7188', '513469fe-f30c-4909-8ad6-8c34dbec91ce', '"img 1845" (monthly)', true),
  ('4f20196d-f1f8-4a41-95c8-edca770190a2', '869e0697-e2c4-4eb7-acb8-743508a242a3', '"2e9ab6c4 f768 ..." file-name title (weekly)', true),
  ('47fa2bb6-b2d0-4939-a02f-1e0405d017b1', '223622b5-e911-4c06-bc26-e1825af8b00c', 'Tropical Friday (weekly)', true),
  ('219bba3c-6bb3-4c2f-b829-477fec4ad1bc', '214afb54-0350-4960-a343-c330cb402a84', 'AFRO + DANCE HALL (weekly) - the 2022-09-01 row is KEPT as a standalone event', false)
        ) s(parent_legacy_id, group_id, label, remove_parent)
        join public.events p on p.legacy_id = s.parent_legacy_id
       where s.remove_parent
    ) x join public.events e on e.id = x.id
    order by x.reason desc
  loop
    if r.flagged then flagged := flagged + 1; continue; end if;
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

    insert into public.removed_event_copies (event_id, legacy_id, group_id, parent_legacy_id, event, refs, reason, batch_id)
    select e.id::text, e.legacy_id, e.recurring_group_id, e.parent_legacy_id, to_jsonb(e), v_refs, r.reason, v_batch
    from public.events e where e.id::text = r.id
    on conflict (event_id) do nothing;

    -- flyer history keeps its record (archived above); only the link to the removed event is cleared
    if v_refs ? 'flyer_history' then
      execute 'update public.flyer_history set event_id = null where event_id::text = $1' using r.id;
    end if;
    for t in select key as tbl from jsonb_each(v_refs) where key <> 'flyer_history' loop
      execute format('delete from public.%I where event_id::text = $1', t.tbl) using r.id;
    end loop;

    delete from public.events where id::text = r.id;
    n := n + 1;
  end loop;
  raise notice 'removed % rows (batch %), flagged and kept: %', n, v_batch, flagged;
end $$;

select 'done. archived: ' || (select count(*) from public.removed_event_copies where reason in ('worker_generated_copy', 'seed_parent_junk_title'))
  || ' (' || (select count(*) from public.removed_event_copies where reason = 'worker_generated_copy') || ' copies + '
  || (select count(*) from public.removed_event_copies where reason = 'seed_parent_junk_title') || ' seed parents). left in public.events: '
  || (select count(*) from public.events e where e.parent_legacy_id in ('a602b4f7-c275-4c26-8c12-006d32450e98', '4ec69ff4-7100-4d8a-adce-7971017cb6d6', '12c5d699-a4c7-4ea6-ac30-19697ead7188', '4f20196d-f1f8-4a41-95c8-edca770190a2', '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', '219bba3c-6bb3-4c2f-b829-477fec4ad1bc')) || ' copies (expect 0), '
  || (select count(*) from public.events e where e.legacy_id in ('a602b4f7-c275-4c26-8c12-006d32450e98', '4ec69ff4-7100-4d8a-adce-7971017cb6d6', '12c5d699-a4c7-4ea6-ac30-19697ead7188', '4f20196d-f1f8-4a41-95c8-edca770190a2', '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', '219bba3c-6bb3-4c2f-b829-477fec4ad1bc') and e.legacy_id <> '219bba3c-6bb3-4c2f-b829-477fec4ad1bc') || ' seed parents (expect 0). 2022 original kept: '
  || (select count(*) from public.events e where e.legacy_id = '219bba3c-6bb3-4c2f-b829-477fec4ad1bc' and e.recurring_group_id is null and not e.is_hidden) || ' (expect 1)' as result;
