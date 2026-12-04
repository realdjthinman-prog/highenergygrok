-- Synthetic data. The backfill file only updates rows whose legacy_id is in the 370-dump list.
\set ON_ERROR_STOP on
insert into public.events (title, event_date, legacy_id, recurring_group_id, is_recurring, is_discontinued, is_hidden, parent_legacy_id, main_page_status)
values
  -- already converted to standalone; must stay that way even though the dump has it as a discontinued weekly seed
  ('AFRO + DANCE HALL', '2022-09-01', '219bba3c-6bb3-4c2f-b829-477fec4ad1bc', null, false, false, false, null, 'approved'),
  -- adopted live row that never got its flags: dump says monthly copy of Afro Plus
  ('Afro Plus Dancehall', '2026-07-02', '02d536ad-3baa-42f7-8af6-a244f1036f64', null, false, false, false, null, 'requested'),
  -- archived copy still present (should not happen after a clean removal; the guard must skip it)
  ('archived copy', '2026-08-02', '16e2a4a4-17b5-422d-9de8-0e7763d17a1b', null, false, false, false, null, 'requested');

create table if not exists public.removed_event_copies (
  event_id text primary key, legacy_id text, group_id text, parent_legacy_id text, removed_at timestamptz not null default now(),
  event jsonb not null, refs jsonb not null default '{}'::jsonb);
insert into public.removed_event_copies (event_id, legacy_id, event)
  select id::text, legacy_id, '{}'::jsonb from public.events where legacy_id = '16e2a4a4-17b5-422d-9de8-0e7763d17a1b';

\echo PREVIEW
\i ../optional/preview_backfill_series_flags.sql
\echo APPLY1
\i ../optional/backfill_series_flags_from_legacy.sql
\echo APPLY2
\i ../optional/backfill_series_flags_from_legacy.sql
do $$ begin
  assert (select recurring_group_id is null and is_recurring = false and is_discontinued = false
            from public.events where legacy_id = '219bba3c-6bb3-4c2f-b829-477fec4ad1bc'),
         '2022 original stayed standalone';
  assert (select recurring_group_id = 'cd952ebc-efa5-46d2-a078-ec429ca44673'
            and is_recurring = true
            and parent_legacy_id = 'a602b4f7-c275-4c26-8c12-006d32450e98'
            and main_page_status = 'approved'
            from public.events where legacy_id = '02d536ad-3baa-42f7-8af6-a244f1036f64'),
         'adopted row received dump flags';
  assert (select recurring_group_id is null and is_recurring = false
            from public.events where legacy_id = '16e2a4a4-17b5-422d-9de8-0e7763d17a1b'),
         'archived row was not updated';
end $$;
\echo BACKFILL_TEST_OK
