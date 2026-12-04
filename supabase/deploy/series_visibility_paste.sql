-- PASTE-READY: Supabase dashboard -> SQL Editor -> New query -> paste this whole file -> Run.
-- Series collapse + visibility for the Events page. Safe to run more than once. Back up first (Database -> Backups).
-- Part 1 adds columns + the events_feed view; part 2 copies series links / hidden / approval flags from the old backup;
-- part 3 is a read-only check. Expected last result: with_group 126 | series 259 | not_visible 20 | feed_rows 246.

-- ===== Part 1: supabase/migrations/20261204120000_series_visibility.sql =====
-- Series collapse + visibility for the Events page (branch fix/series-collapse-visibility).
-- Idempotent: safe to run more than once. Adds columns, a time parser and the read-only view public.events_feed.
-- It changes no existing rows (the data backfill is supabase/backfill/20261204_series_visibility_backfill.sql).
--
-- Series key: recurring_group_id (a uuid stored as text, the same column the legacy import uses). Rows that share it are
-- one series; a row without it is its own series. Every occurrence stays its own row with its own flyer and details;
-- events_feed only picks which occurrence represents the series on the timeline.

-- 1. Columns (most already exist from the legacy-columns migration; these are no-ops then).
alter table public.events
  add column if not exists is_hidden                 boolean not null default false,
  add column if not exists is_discontinued           boolean not null default false,
  add column if not exists is_recurring              boolean not null default false,
  add column if not exists recurring_group_id        text,
  add column if not exists parent_legacy_id          text,
  add column if not exists recurring_frequency       text,
  add column if not exists recurring_day_of_week     integer,
  add column if not exists recurring_monthly_ordinal integer,
  add column if not exists recurrence_end_date       date,
  add column if not exists event_tz                  text,
  add column if not exists starts_at                 timestamptz,
  add column if not exists ends_at                   timestamptz,
  add column if not exists main_page_status          text,         -- 'approved' | 'requested' | 'denied' | 'private'; NULL = approved (new uploads)
  add column if not exists status_changed_at         timestamptz;  -- when status last changed (postponed/cancelled stay visible 48h)

comment on column public.events.recurring_group_id is 'Series key (uuid as text). Occurrences sharing it are one series on the Events page; NULL = standalone event.';
comment on column public.events.main_page_status is 'Main-page approval. NULL counts as approved. Only approved rows appear in events_feed.';

create index if not exists events_recurring_group_idx on public.events (recurring_group_id) where recurring_group_id is not null;
create index if not exists events_event_date_idx on public.events (event_date);

-- 2. Lenient wall-clock parser for start_time / end_time text ('22:00', '9:00 PM', '10pm', 'noon'); NULL when unparseable ('TBD').
create or replace function public.he_parse_time(t text) returns time
language plpgsql immutable as $$
declare m text[]; h int; mi int;
begin
  if t is null then return null; end if;
  t := lower(btrim(t));
  if t = 'noon' then return time '12:00'; end if;
  if t = 'midnight' then return time '00:00'; end if;
  m := regexp_match(t, '^(\d{1,2})(?:[:.](\d{2}))?(?::\d{2})?\s*([ap])?\.?\s*m?\.?$');
  if m is null then return null; end if;
  h := m[1]::int; mi := coalesce(m[2], '0')::int;
  if mi > 59 then return null; end if;
  if m[3] is not null then
    if h < 1 or h > 12 then return null; end if;
    if m[3] = 'a' then h := case when h = 12 then 0 else h end;
    else h := case when h = 12 then 12 else h + 12 end; end if;
  else
    if m[2] is null then return null; end if;  -- a bare number like '9' is ambiguous
    if h = 24 and mi = 0 then h := 0; end if;
    if h > 23 then return null; end if;
  end if;
  return make_time(h, mi, 0);
end $$;

-- 3. events_feed: visible events, one row per series.
--    Visibility (same rules as the original site): not hidden, not discontinued, main_page_status approved (NULL = approved),
--    status active/NULL, or postponed/cancelled changed within the last 48 hours.
--    Representative: the first occurrence that has not ended yet (ends_at; else start + end_time / start + 5h; else end of its
--    calendar day, all in the venue zone, default America/Detroit), else the most recent past occurrence.
--    Extra columns: series_key, event_day, ends_estimate, is_upcoming, series_count, series_upcoming_count, series_first_date,
--    series_last_date, prev/next occurrence (relative to the representative), occurrence_index (1-based).
do $$
declare dtype text; day_expr text;
begin
  select format_type(a.atttypid, a.atttypmod) into dtype
    from pg_attribute a where a.attrelid = 'public.events'::regclass and a.attname = 'event_date' and not a.attisdropped;
  day_expr := case
    when dtype = 'date' then 'e.event_date'
    when dtype like 'timestamp with time zone%' then '(e.event_date at time zone ''UTC'')::date'   -- stored as a UTC calendar date
    when dtype like 'timestamp%' then 'e.event_date::date'
    else 'left(e.event_date::text, 10)::date' end;

  execute 'drop view if exists public.events_feed';
  execute format($v$
    create view public.events_feed with (security_invoker = true) as
    with tz as (select name from pg_timezone_names),
    vis as (
      select e.*,
             coalesce(nullif(btrim(e.recurring_group_id::text), ''), e.id::text) as series_key,
             %1$s as event_day,
             coalesce(tz.name, 'America/Detroit') as zone,
             public.he_parse_time(e.start_time::text) as st,
             public.he_parse_time(e.end_time::text)   as et
        from public.events e
        left join tz on tz.name = e.event_tz
       where coalesce(e.is_hidden, false) = false
         and coalesce(e.is_discontinued, false) = false
         and coalesce(e.main_page_status, 'approved') = 'approved'
         and (e.status is null or e.status::text = 'active'
              or (e.status::text in ('postponed', 'cancelled') and e.status_changed_at > now() - interval '48 hours'))
    ),
    timed as (
      select v.*,
             case
               when v.ends_at is not null then v.ends_at
               when v.starts_at is not null then v.starts_at + interval '5 hours'
               when v.st is not null then ((v.event_day + v.st) at time zone v.zone)
                    + case when v.et is null then interval '5 hours'
                           when v.et <= v.st then (v.et - v.st) + interval '24 hours'
                           else v.et - v.st end
               else ((v.event_day + 1)::timestamp at time zone v.zone)
             end as ends_estimate
        from vis v
    ),
    flagged as (
      select t.*, (t.ends_estimate > now()) as is_upcoming,
             row_number() over w as occurrence_index,
             count(*) over (partition by t.series_key) as series_count,
             count(*) filter (where t.ends_estimate > now()) over (partition by t.series_key) as series_upcoming_count,
             min(t.event_day) over (partition by t.series_key) as series_first_date,
             max(t.event_day) over (partition by t.series_key) as series_last_date,
             lag(t.id)        over w as prev_occurrence_id,
             lag(t.event_day) over w as prev_occurrence_date,
             lead(t.id)        over w as next_occurrence_id,
             lead(t.event_day) over w as next_occurrence_date
        from timed t
      window w as (partition by t.series_key order by t.event_day, t.st nulls last, t.id)
    )
    select distinct on (f.series_key)
           f.*
      from flagged f
     order by f.series_key,
              f.is_upcoming desc,
              case when f.is_upcoming then f.event_day end asc,
              f.event_day desc,
              f.st nulls last, f.id
  $v$, day_expr);
end $$;

-- helper columns zone/st/et are internal; keep them (harmless) but document the public ones above.
comment on view public.events_feed is 'One visible row per series (recurring_group_id, else id). Display only: occurrences stay separate rows in public.events.';
grant select on public.events_feed to anon, authenticated;

-- ===== Part 2: supabase/backfill/20261204_series_visibility_backfill.sql =====
-- Series + visibility backfill from the original app's backup.sql (370 events). Generated by scripts/gen_series_backfill.py.
-- Run AFTER supabase/migrations/20261204120000_series_visibility.sql. Idempotent: re-running sets the same values.
-- Matches public.events.legacy_id = old events.id and copies only series links and visibility flags.
-- Does not touch titles, dates, flyers or anything else. Rows without a legacy_id (new uploads) are left alone.
drop table if exists _series_backfill;
create temp table _series_backfill (
  legacy_id text primary key, recurring_group_id text, is_recurring boolean, parent_legacy_id text,
  recurring_frequency text, recurring_day_of_week text, recurring_monthly_ordinal text, recurrence_end_date text,
  is_hidden boolean, is_discontinued boolean, main_page_status text, status_changed_at text
);

insert into _series_backfill values
  ('01e8d1ad-3f31-403c-bbd2-a624ae927895', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('02d536ad-3baa-42f7-8af6-a244f1036f64', 'cd952ebc-efa5-46d2-a078-ec429ca44673', true, 'a602b4f7-c275-4c26-8c12-006d32450e98', 'monthly', null, null, null, false, false, 'approved', null),
  ('02d9b957-a74a-43f6-960e-21d61ca205b3', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('033ff4f1-404e-40fc-bbb0-70b061664548', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('04d18981-1936-4210-8136-4bb3815485e6', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('05fb8468-9971-4b7a-9101-92e97f046105', null, false, null, null, null, null, null, false, false, 'requested', null),
  ('07db258f-bc13-401a-8017-57038aeb9138', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('097bb8ee-b6e2-4f34-964e-30b614b48c72', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('0b8aa501-3dc1-48ab-9ff4-7e5c320e583a', null, false, null, null, null, null, null, true, false, 'approved', null),
  ('0c85f67c-6fd1-41ce-86e3-e7fb9a838acd', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('0cb68bb3-5321-44f2-b184-cbf3a0d8dbc1', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('0d3dbd4d-b16b-491d-869a-00abc9318a63', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('0e5c7091-c4c4-440b-84b3-5623b8c4cb08', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('0f21861c-435c-48ef-bae3-c8f43cf1036a', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('10c12e0c-4b08-4c93-86da-eb62486ba910', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('12c5d699-a4c7-4ea6-ac30-19697ead7188', '513469fe-f30c-4909-8ad6-8c34dbec91ce', true, null, 'monthly', null, null, null, true, false, 'approved', null),
  ('137bbb97-c276-4393-8f3a-d6eaddc62874', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('13c44e38-58e0-460b-9b1e-6107f8988d82', null, false, null, null, null, null, null, false, false, 'requested', null),
  ('148a205b-baaa-4154-8b95-30bd7381fa8b', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('14acbd70-dbf5-4ab4-baba-2e40afc8a13d', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('16658f83-e9b0-434e-ba38-dd412901deea', '513469fe-f30c-4909-8ad6-8c34dbec91ce', true, '12c5d699-a4c7-4ea6-ac30-19697ead7188', 'monthly', null, null, null, false, false, 'approved', null),
  ('16722a21-d091-41c7-b1a8-dc880491ba09', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('16e2a4a4-17b5-422d-9de8-0e7763d17a1b', 'cd952ebc-efa5-46d2-a078-ec429ca44673', true, 'a602b4f7-c275-4c26-8c12-006d32450e98', 'monthly', null, null, null, false, false, 'approved', null),
  ('17d1327e-3a8f-4a08-8faa-c479fb466745', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('17dbc25e-6894-4b2c-b7b2-3d436d92a1a6', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('18bac87d-3880-46b7-8db8-6fdf97d8fe7f', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('1985e4b4-6ead-405e-b469-b634f9b224da', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('1a11a1c4-b0ee-4ee9-9920-2bd719b31a17', '214afb54-0350-4960-a343-c330cb402a84', true, '219bba3c-6bb3-4c2f-b829-477fec4ad1bc', 'weekly', null, null, null, false, false, 'approved', null),
  ('1b0f6b7b-8c86-4078-83de-f4635d1786f0', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('1c85d3fd-a04d-492d-87e6-55843bd4b90d', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('1cd2b226-07c5-4cc8-a701-3cf2df0bd78f', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('1d637ef5-a8a2-413d-8633-965eddb8fdf9', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('1ddbfe09-2479-469c-8b66-5ab4d9692466', 'bb895ec6-23a6-40ae-b360-843b722dea41', true, '4ec69ff4-7100-4d8a-adce-7971017cb6d6', 'monthly', null, null, null, false, false, 'approved', null),
  ('1df16e11-9fa9-481c-8ef2-29cbd2e0c911', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('1eb08414-f028-4c0f-ae48-60c363b18a3f', '9f95e2be-d97b-46dd-96f3-a0edc8a49d48', true, null, null, null, null, null, false, false, 'approved', null),
  ('1f1ee7f5-3078-463b-86d0-153e6416abf0', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('1f3578ba-2a9f-45b5-87cd-5393a63cf80c', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('1f9c87f8-d794-4e58-9578-11fa03725d18', 'cd952ebc-efa5-46d2-a078-ec429ca44673', true, 'a602b4f7-c275-4c26-8c12-006d32450e98', 'monthly', null, null, null, false, false, 'approved', null),
  ('1fe78db1-2501-400c-a48a-49767b94e397', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('203d0a38-a20d-4bf4-bba5-58a279eec20d', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('206adcbd-91bb-4653-bf5d-6dad0661c086', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('219bba3c-6bb3-4c2f-b829-477fec4ad1bc', '214afb54-0350-4960-a343-c330cb402a84', true, null, 'weekly', null, null, '2026-05-13', false, true, 'approved', null),
  ('21b11432-738c-4576-8529-b498372d64ea', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('21ec9942-c80a-4b92-ab36-83e566d496c5', null, false, null, null, null, null, null, true, false, 'approved', null),
  ('222cbe98-a8d7-43a9-a56d-adacdb1085c4', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('2232f5c2-e27e-4024-a493-3252a26ceec5', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('224d5a40-a4d0-49b3-a316-18e60fdb7f25', '68c6de45-dc91-4825-aa00-174878db1687', true, null, null, null, null, null, false, false, 'approved', null),
  ('22b80d0a-b67f-477f-bc85-7f5bb2203b79', 'bb895ec6-23a6-40ae-b360-843b722dea41', true, '4ec69ff4-7100-4d8a-adce-7971017cb6d6', 'monthly', null, null, null, false, false, 'approved', null),
  ('22da96b5-64f3-48c2-b5ba-e0c4ed70b7d5', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('2410b34d-321b-4e0f-a99c-f13353f6bdf1', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('2454446b-886f-49f2-bcd4-09e7c52e0ecf', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('2568813f-c742-46cf-816e-8020280b88d4', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('27a79050-9768-487b-8e1e-e27a4a351203', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('28283166-38d3-4b86-af04-3636252ca516', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('284c15a5-872a-41d9-b651-79f787b4b77c', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('28a25ff6-424e-4571-a0c2-948f1aeba838', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('29785419-34ad-4fe7-bc9b-b299d5e55bd9', 'cd952ebc-efa5-46d2-a078-ec429ca44673', true, 'a602b4f7-c275-4c26-8c12-006d32450e98', 'monthly', null, null, null, false, false, 'approved', null),
  ('2988fd98-c208-4359-b0e2-9f60f0276d78', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('29e95600-0d81-46ad-b32d-f0f1f92e810d', '79c64895-372d-4b6d-9bf0-f69051947aad', true, null, null, null, null, null, false, false, 'approved', null),
  ('2afa95ec-2540-4b2d-aeed-062f1372fc56', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('2b031388-f696-4ecd-99e6-1af73bb9284f', 'bb895ec6-23a6-40ae-b360-843b722dea41', true, '4ec69ff4-7100-4d8a-adce-7971017cb6d6', 'monthly', null, null, null, false, false, 'approved', null),
  ('2bb94a1a-e257-44e3-bb6c-96160bac5334', '7dbc518e-77fc-464f-a4b2-74ac18939b33', true, null, null, null, null, null, false, false, 'approved', null),
  ('2be08569-3658-4bcc-bca4-fdf82da16837', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('2d563b9a-0669-4a5c-8ed8-c1b441153b3f', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('2e4a21be-dcce-48d5-a150-9b64a6368bcd', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('2ebbd39d-f7c6-496b-9a99-332713e3771a', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('2f6a5fd6-9529-4e66-9a0c-36b1ec62eac8', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('2fa26a90-f9fe-4fbe-ae64-f4b7cb2ec82d', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('2faa0d79-668e-4d17-bf51-d715afc73f4b', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('2fd28ce0-1433-43dd-8d40-8b09f7ab91bf', null, false, null, null, null, null, null, true, false, 'approved', null),
  ('304f8e79-f963-4537-b3b5-1337fd2597c2', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('312c1131-98a2-4dfd-b1b9-349fdc9d9e22', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('31d8e654-6b2c-4f65-8447-4a79e36d9e3d', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('32804ea4-a318-4cae-9c35-96117574401f', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('329adc7b-3f95-4b46-afc9-d670af393df4', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('330e61dd-7832-4f2f-90aa-2bae97f3be3a', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('3334dc91-6a3d-4c41-864e-7e9e3957fb51', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('337fa3b0-a246-4fe5-9961-100b52e60c71', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('352abede-55f5-4d09-b852-ec2190a483c8', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('3734beff-fd01-4603-a18d-a812c7ab54dd', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('3760526b-5a36-46d2-995e-9860c1c9296c', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('37945a20-859b-4444-bb5d-b86eac3e63c7', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('37fffcb7-6da5-494c-ba5b-0f25a351ee60', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('3a2f28a7-b55a-4141-b15d-aed16f305e5d', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('3b200d0a-c1fc-44f9-b13e-9ea307191329', null, false, null, null, null, null, null, true, false, 'approved', null),
  ('3cd976b5-7d2c-4dd4-9244-b3e9d17aa218', 'bb895ec6-23a6-40ae-b360-843b722dea41', true, '4ec69ff4-7100-4d8a-adce-7971017cb6d6', 'monthly', null, null, null, false, false, 'approved', null),
  ('3f3d5108-b101-4fb5-b970-59e3d9fcc835', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('3ff68284-60d6-40c6-a58f-7f94b88c96e3', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('408472c3-438d-43d0-a8ef-ce795925bef1', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('43be1371-f732-4638-bdf1-dd95dc69d01c', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('43cae066-5d04-4032-a282-fddc9dbaefd3', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('43fa7549-5c26-44f5-810c-c6f784f68286', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('4545e028-d537-459a-b243-6c09c05e1416', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('45a916a1-1049-4f71-b95b-87b55feebdc2', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('462d8977-3153-4ce7-bfb2-fc34840fe0a0', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('4631fc09-20fe-4374-acf2-889aed46d4d0', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('46a70137-11b4-4777-882b-333f8b02a3fb', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('46f182b5-e5ef-4282-a6b7-d235e79e03f3', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('46f31dd2-9712-45a7-80f5-efe5585c1272', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('47c6c26c-dd3e-477d-9f7a-bb0ae41e703a', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('47fa2bb6-b2d0-4939-a02f-1e0405d017b1', '223622b5-e911-4c06-bc26-e1825af8b00c', true, null, 'weekly', null, null, null, true, false, 'approved', null),
  ('47fb265a-5942-450e-b832-92331123813c', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('480adb77-9f5c-451a-a649-f347084f5af1', 'bb895ec6-23a6-40ae-b360-843b722dea41', true, '4ec69ff4-7100-4d8a-adce-7971017cb6d6', 'monthly', null, null, null, false, false, 'approved', null),
  ('48621014-0867-4250-96b8-d8786e5ed851', '214afb54-0350-4960-a343-c330cb402a84', true, '219bba3c-6bb3-4c2f-b829-477fec4ad1bc', 'weekly', null, null, null, false, false, 'approved', null),
  ('4a00f584-1f4e-4f49-a3bd-ea5b743ea769', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('4aa9cf27-93ae-499d-bd35-f83fcff2ad5c', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('4b6773e2-039e-440e-acca-ebac3fc24e96', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('4b6db331-0c60-48f5-aea1-f95f323bf7ec', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('4bf101be-bf4e-4c0b-a1ed-9f35f31f3675', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('4c895d09-5447-406a-a4f1-be9660a727f4', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('4cb8cbe1-cd84-4b87-a35a-8d2a3a33552b', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('4d06d01b-d7c6-4829-87ac-f9df593d1200', '214afb54-0350-4960-a343-c330cb402a84', true, '219bba3c-6bb3-4c2f-b829-477fec4ad1bc', 'weekly', null, null, null, false, false, 'approved', null),
  ('4e9a36ca-996f-44b1-832f-18e7b2f54ea3', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('4ec69ff4-7100-4d8a-adce-7971017cb6d6', 'bb895ec6-23a6-40ae-b360-843b722dea41', true, null, 'monthly', null, null, null, true, false, 'approved', null),
  ('4f20196d-f1f8-4a41-95c8-edca770190a2', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, null, 'weekly', null, null, null, true, false, 'approved', null),
  ('5029e822-c8a2-458d-b598-9d5a864af7c0', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('51753a17-97c8-41d9-93e6-e508d62b8523', '513469fe-f30c-4909-8ad6-8c34dbec91ce', true, '12c5d699-a4c7-4ea6-ac30-19697ead7188', 'monthly', null, null, null, false, false, 'approved', null),
  ('53e9e6dd-bf3e-4513-8e64-80ab714e596b', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('541fdce5-94b7-4494-8d22-9671b96e0a63', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('552bfd89-90cc-4078-abbd-af90ce02dade', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('559b1094-e234-401e-9d95-338449a8b608', '214afb54-0350-4960-a343-c330cb402a84', true, '219bba3c-6bb3-4c2f-b829-477fec4ad1bc', 'weekly', null, null, null, false, false, 'approved', null),
  ('5720a7fe-bea3-4bdb-ac93-e8d9e13ba8d1', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('5952d5a7-fce5-446b-98c3-a92fa32af819', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('596dbaef-94be-410e-831b-06822e8dea83', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('5a4aa2dd-52f4-4939-95f7-6423bca0713e', '214afb54-0350-4960-a343-c330cb402a84', true, '219bba3c-6bb3-4c2f-b829-477fec4ad1bc', 'weekly', null, null, null, false, false, 'approved', null),
  ('5c31adf7-930b-48ef-a21e-e0c26803c66d', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('5cfc4e41-e32d-409e-a3ef-51823f9d6e5a', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('5d4a286f-ba21-4fb1-8b5a-3482c577ad93', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('5da49faf-6f2f-4787-a8bc-d6c43c666281', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('5db9a117-55d8-4f3c-8f6c-42f1826fd701', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('60886e33-d601-4a13-b7c6-73be7b51e3c3', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('61a2962e-20b3-4f74-8760-885b7dc89928', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('623f7b9d-9f90-4fd1-abad-58f563d7ebc9', 'cd952ebc-efa5-46d2-a078-ec429ca44673', true, 'a602b4f7-c275-4c26-8c12-006d32450e98', 'monthly', null, null, null, false, false, 'approved', null),
  ('6290ed23-f7b3-47ba-8be8-8ba5afe80199', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('645a0e81-63bc-499d-a2c5-396d5e5b114e', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('64785014-4bf7-4316-9061-7b4e9c81dda4', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('65fb56db-8451-431a-808d-cebc2f72ef7a', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('6617261d-df23-45cd-a00a-9835f1f71efe', 'bb895ec6-23a6-40ae-b360-843b722dea41', true, '4ec69ff4-7100-4d8a-adce-7971017cb6d6', 'monthly', null, null, null, false, false, 'approved', null),
  ('66275ed1-bc7b-4b9c-a682-615bb5af9aa4', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('66ba9110-657a-46d7-89b1-cea0ab4215cd', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('67757b4e-2cea-45db-babe-af76df212d7b', '513469fe-f30c-4909-8ad6-8c34dbec91ce', true, '12c5d699-a4c7-4ea6-ac30-19697ead7188', 'monthly', null, null, null, false, false, 'approved', null),
  ('67e77670-32c5-4ff8-a655-73805db9b98e', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('681a68f5-0f08-4809-a275-ae2227013a0b', '513469fe-f30c-4909-8ad6-8c34dbec91ce', true, '12c5d699-a4c7-4ea6-ac30-19697ead7188', 'monthly', null, null, null, false, false, 'approved', null),
  ('689cc628-10b2-4254-a318-63f25df4ef1d', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('68e9dac9-0a9b-49cd-aeb8-e929d7a6043f', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('69559a14-6d30-4c05-ade4-65d34d78eae0', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('6a838d93-98a4-4cae-8fd7-9b11fabaf9ad', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('6abcc04b-d7f4-45ab-87a9-374ab7aec7e2', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('6b255b62-e41a-4e7f-b18a-554907002a13', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('6b967425-2f09-4cf9-809e-661395303286', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('6bdfc35e-1b42-467e-b734-0e808561be2d', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('6c1a3f78-1f24-42fa-8f58-75dcf2a42067', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('6cea0bff-e24c-4fb0-b804-feb91f2cf835', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('6d8e4caa-72f5-4ffd-a2f4-5481e457afbf', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('6e4faa0d-d3cf-4e65-9138-6eb487e7766b', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('6e84b391-0821-4f24-9a37-9b09afa1d61b', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('6f4b573e-de67-4175-944e-458cd775fe7d', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('6f77932d-bfa9-449f-866d-5c07f9215537', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('700e6965-3b43-4794-a1a0-614d6cd066f4', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('70a4680f-921d-4b57-94ad-8eab418e7cec', '214afb54-0350-4960-a343-c330cb402a84', true, '219bba3c-6bb3-4c2f-b829-477fec4ad1bc', 'weekly', null, null, null, false, false, 'approved', null),
  ('728b4bc6-f47c-42d3-9fd6-39f312ac9a9a', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('72cd634a-9fdc-46ab-8085-b6f0c8557ac3', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('742db745-623c-4c97-9370-3191f2f835bd', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('76313e15-e7b8-41a9-8e7b-c85c5df5f55a', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('780a419f-3fab-46f4-968c-dd0946dff991', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('78b9bbad-1233-46e5-915d-c7304b45f6ab', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('798b8d08-4aa4-4273-8186-e2ebdebc7137', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('7a1cdc91-56ed-49d3-8ae2-a9600051a931', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('7a460322-250d-41af-a914-ab28c2069792', '513469fe-f30c-4909-8ad6-8c34dbec91ce', true, '12c5d699-a4c7-4ea6-ac30-19697ead7188', 'monthly', null, null, null, false, false, 'approved', null),
  ('7ac05c56-9741-4fdf-91f3-c3fde67dd12d', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('7ae2a023-7a09-4b9a-9085-a91c7ce3ab8a', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('7af72236-584e-4e49-8699-cd22c9ec0403', '945f906d-8d5a-49b6-97ad-fc15f0c9ab30', true, null, null, null, null, null, false, false, 'approved', null),
  ('7b3ac91f-a045-49fc-a71a-5e1dc5eb5e83', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('7e3b9987-526e-4a89-8717-8aa9f4457611', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('7e584a37-f126-40d8-b9f3-4a6495754fd9', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('7e8f806c-c7f5-4d34-9826-17370fb4b6f9', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('7f0e567f-903f-4223-8423-57f190dd7692', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('7f18dde5-2bec-4a02-b571-4c0e4bf016a3', 'bb895ec6-23a6-40ae-b360-843b722dea41', true, '4ec69ff4-7100-4d8a-adce-7971017cb6d6', 'monthly', null, null, null, false, false, 'approved', null),
  ('7f37ff92-f8e9-4a7e-b2f8-c51fee9884be', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('7f716037-ae41-4fe5-affe-04bdee1f6e23', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('80e7fb23-e11f-4856-8966-df8079263c9a', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('81433cb9-6c08-4d50-a059-d710b87a884f', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('81c91075-d388-4232-a09c-61ba3a02c6ca', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('8212ee0b-1ca2-456b-a6c1-c8ed7502a3da', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('82153b83-413a-475b-9cd8-58f7ebbf3a6e', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('83ed6341-52b2-48ad-97c6-32c5569b3b39', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('84105766-5530-4be0-b626-ae571834db28', 'cd952ebc-efa5-46d2-a078-ec429ca44673', true, 'a602b4f7-c275-4c26-8c12-006d32450e98', 'monthly', null, null, null, false, false, 'approved', null),
  ('8418714b-4c75-440e-899a-b8cdc3eba807', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('842d7122-a72d-4549-ab64-3544ddab7cc9', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('8530566a-40e4-4bef-af95-657041e93d92', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('86076679-f3f8-4122-9d2e-3d1305e8e2fe', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('86147de1-8015-4b75-a448-ecaee6cac74d', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('86b4004e-9412-480f-9dcb-b6e6849c47e3', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('86c2e182-a8fa-4282-9841-8cf85d75b704', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('88106f42-3d19-41b9-b46d-1b7cd6ff3135', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('882f44a7-88ca-489f-b263-ba85c1b4ae49', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('883991c4-f7ff-49dc-a23e-39da12de5f80', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('88d29369-d144-4db5-b7ed-98a57220ebd4', '513469fe-f30c-4909-8ad6-8c34dbec91ce', true, '12c5d699-a4c7-4ea6-ac30-19697ead7188', 'monthly', null, null, null, false, false, 'approved', null),
  ('88d9fd34-6e3f-4a46-b11b-2c431dfe7b98', '513469fe-f30c-4909-8ad6-8c34dbec91ce', true, '12c5d699-a4c7-4ea6-ac30-19697ead7188', 'monthly', null, null, null, false, false, 'approved', null),
  ('88dc6000-823f-4ddd-b096-8e70db723ad6', 'cd952ebc-efa5-46d2-a078-ec429ca44673', true, 'a602b4f7-c275-4c26-8c12-006d32450e98', 'monthly', null, null, null, false, false, 'approved', null),
  ('88fae002-abe9-4bef-a827-0fdd93ad4bfa', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('8a0c7646-b784-42d5-81ab-281bf244b995', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('8b04cce9-0511-4deb-bd11-7fad4b9e259f', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('8c8ed15d-37e1-49ce-927c-412f72eb4af1', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('8e02206d-ed76-4e00-8f6e-61470433c84a', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('8e44fc11-1ded-44bc-a540-07892aee773d', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('8eadd1ac-2c51-499b-a5fa-d809246e31bc', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('8fc25270-f58b-4843-a4dc-4f6fece0b9c8', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('9069cad0-9d0c-4204-881d-8e0edf0ba983', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('90b50b61-8a01-4a56-a66e-c6eea20d562d', '214afb54-0350-4960-a343-c330cb402a84', true, '219bba3c-6bb3-4c2f-b829-477fec4ad1bc', 'weekly', null, null, null, false, false, 'approved', null),
  ('90cd3bb1-e674-4282-96ee-7a820cde9d24', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('91db8638-0512-4d1f-ad58-36947c89cb6a', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('92434bb8-31c0-41f4-9f09-bf67ff557691', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('92991848-c8f1-49cf-90ee-c1cd0e904b76', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('939fa53b-d57b-41cb-873f-ed6a6b48dc9c', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('940486cf-46dd-40e3-9d68-83cd60563a94', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', null, null, null, null, true, false, 'approved', null),
  ('942ee732-58df-472f-a56f-11118c4cd89c', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('95866f4a-42b2-4f84-b5be-1c689d7bb13d', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('95890202-a3cd-4386-82f4-6257b644d311', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('96a25222-997b-4b62-a1d2-f2b2231436f3', 'b9992cf6-e112-4082-8219-2d61d3577e17', true, null, null, null, null, null, false, false, 'approved', null),
  ('96b4c62a-9c7d-49d7-a13d-70398786476c', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('98179db4-bf27-4991-88d7-5b210ddc1a19', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('98d98ecf-8a62-4743-8e83-b2a2563a04ed', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('98f9c9df-48f3-43c9-aefb-ff258a734e78', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('994e462d-8e0a-4f83-aa2e-345dbfed2274', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('9ab6bd91-3e95-455b-8f3e-ff30eb6d9643', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('9b17d1e8-4fad-4189-8e23-f5b37a3b295d', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('9b61d874-fe58-4106-8c22-6c768339d1ca', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('9b68f1dc-86a6-4a9d-af54-173706e5bae2', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('9c5d45d9-efa2-4682-8b2f-7d6969b9c62f', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('9cf7a00d-05a6-4ef5-b3d5-643e3fc905af', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('9d1aeb57-05c8-46ab-95d6-8f002b6f5464', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('9daa63b0-7faa-4b5f-b1a2-ea676f9d3cd8', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('9debcd77-2352-4318-9787-dbf0a59457d6', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('9e45772d-279b-46a5-9fd2-c15d96ab3f69', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('9fed440e-989e-4f50-a6a8-b147ed27b242', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('a02f882c-7675-4a73-ba1b-bd193d70afce', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('a1150f0b-1669-43bf-8448-4789588961f0', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('a14cf2c8-95f0-4789-86e2-daae8eb81a63', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('a1b701fb-cd2a-45b8-b34c-357ce6f14fcb', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('a2ab16ff-a8b1-4269-b4d0-aebb0998d3f1', null, false, null, null, null, null, null, false, false, 'requested', null),
  ('a502721e-8970-408a-9bb2-3430c44c1e71', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('a602b4f7-c275-4c26-8c12-006d32450e98', 'cd952ebc-efa5-46d2-a078-ec429ca44673', true, null, 'monthly', null, null, null, true, false, 'approved', null),
  ('a629bd83-9b23-46a0-b344-a825a7a7930f', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('a7f5d7c3-a23a-4249-8702-bfea3dbdd92e', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('a8329148-29dc-45d5-99ba-356fd0aec257', '214afb54-0350-4960-a343-c330cb402a84', true, '219bba3c-6bb3-4c2f-b829-477fec4ad1bc', 'weekly', null, null, null, false, false, 'approved', null),
  ('aa564d45-0026-48a3-a22b-d4e57060e900', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('aaf56537-b5c9-4d60-9e42-7dad877e3946', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('abf6a0d5-04ac-41bc-bbce-7f6a807e1b81', '513469fe-f30c-4909-8ad6-8c34dbec91ce', true, '12c5d699-a4c7-4ea6-ac30-19697ead7188', 'monthly', null, null, null, false, false, 'approved', null),
  ('aced93fa-fd18-4b0d-81d5-51cbd5c608c0', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('ad773c38-6801-4a5d-ab46-265fcd6438f0', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('afff7f83-ffca-483f-b3c7-21a183791b36', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('b02edfd6-3654-489e-aa78-0410ee49db00', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('b10c3cad-60ad-4329-ac4b-2d75504043b0', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('b16bf58b-bb80-4852-a5c1-9a494c362882', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('b346d658-9bb8-477a-a3b3-14cb6dbb711c', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('b4afde02-42dc-4509-a7b5-fb3fea822af9', null, false, null, null, null, null, null, true, false, 'approved', null),
  ('b4d97bb1-3ee2-4717-82dd-036e6ce78420', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('b634ee9b-4a87-46a7-a6fd-1c401e35caf4', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('b6805458-b2f1-4818-b626-3a9a242c53a1', '6e81586b-8f54-4a06-9c2a-fb1b9f4209dd', true, null, null, null, null, null, true, false, 'approved', null),
  ('b731d584-3709-4361-ad34-cde6adc670b9', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('b7a02ef5-8d30-4c5a-90c8-d48f71a47067', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('b7a14722-5a73-4b5b-b53f-934d432bd00c', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('b7e0ccc2-2ce6-401c-9f7e-d4bd6c47b2ae', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('b7f035a8-083c-429d-a5d2-a969ffc57acc', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('b804ba79-6697-47b0-a3ea-2c770ceef054', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('bb45bc36-ea88-47ed-b844-01cb13eef10d', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('bb676825-1f24-4c5b-92e6-6b4b79645a28', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('bb9c75d3-16a7-4733-928a-87133d94a4e1', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('bc46c2e1-a3f4-4e43-b688-f634c711e6c7', '513469fe-f30c-4909-8ad6-8c34dbec91ce', true, '12c5d699-a4c7-4ea6-ac30-19697ead7188', 'monthly', null, null, null, false, false, 'approved', null),
  ('bc6d0fc7-e819-466d-b371-6ddd093acf7e', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('bd7f885d-464d-4e0c-85a1-bc6cb5c0d503', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('be126cd5-7a36-47b5-93c8-8346f3e2afde', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('be8a52a9-ead8-4c64-962c-11b9d210a645', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('bec28965-71c7-4009-99b2-14ddcefb771a', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('c10ce25d-6782-4ec1-99dc-57b02d45e532', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('c1e2cd94-91e3-4101-b9d3-b6fe70fa97e8', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('c1ff3618-81af-4ff0-9ce4-13d9fa7f4759', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('c1ffccfb-ff14-4bf1-bbac-37fb2b022304', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('c3b0fad3-a316-4298-86b4-3396cb7f6c62', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('c40f56e0-390c-47bc-91b7-693358702f7c', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('c457282a-3fcf-49d4-b8fa-fd41eb2453db', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('c46dac89-7bbb-4bed-9d92-22a756467ec1', null, false, null, null, null, null, null, false, false, 'denied', null),
  ('c70bf088-0040-4bca-9f7b-4cef2a587570', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('c821a5ac-88f8-440d-b415-4f75f3bc8bec', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('c82d707b-5e4a-48f2-a8b2-cfe119588a20', 'bb895ec6-23a6-40ae-b360-843b722dea41', true, '4ec69ff4-7100-4d8a-adce-7971017cb6d6', 'monthly', null, null, null, false, false, 'approved', null),
  ('c8503328-a765-40e0-9a92-25e15a2d2adb', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('c91aca13-fab2-4a84-ad31-4b8183501e6b', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('c9d29184-7f7e-4ed7-bc9e-c7eeedfa9921', 'e98a8985-8f7a-4706-a227-ad0507b98e6d', true, null, null, null, null, null, false, false, 'approved', null),
  ('ca3ad8dc-0dba-4e1c-8091-e5c039c70398', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('cbf1da50-84b9-42d4-a684-74cec1817c96', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('cc65c58b-d59b-4db1-8df9-33326c0d2ea5', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('cdc939e4-46fe-413a-92db-b2150154b821', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('ced9cbee-ea8e-449b-9d7c-bb1d4f6ac9d4', '0bf02fbc-45bd-4e20-a173-ef1a2278572c', true, null, null, null, null, null, false, false, 'approved', null),
  ('cf4b2037-2f79-4a49-a636-2ada62f18bc4', 'bb895ec6-23a6-40ae-b360-843b722dea41', true, '4ec69ff4-7100-4d8a-adce-7971017cb6d6', 'monthly', null, null, null, false, false, 'approved', null),
  ('cf81d395-1a76-410b-86e8-6460aaef10ab', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('cff12ab9-3b24-4bb9-a4d9-e3a345541d06', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('d0d00846-6101-4548-8dcb-09036fe76dc0', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('d12a1824-e4bc-4864-a776-41f47d5070bc', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('d19d03ce-f8e5-49ae-99ba-1b149e7dc4b7', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('d21e2bf4-3800-4cfa-abf4-15f8000af6cd', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('d29f69f5-1344-4a82-98b4-f7eefc8d2b5f', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('d2f3979e-90b7-4d8d-9e1d-54addc6b7780', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('d36a9b10-574e-4b07-8dd3-12ca05534d72', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('d458d895-e941-4711-b72e-18c4544cabe5', 'bb895ec6-23a6-40ae-b360-843b722dea41', true, '4ec69ff4-7100-4d8a-adce-7971017cb6d6', 'monthly', null, null, null, false, false, 'approved', null),
  ('d680f282-f3a2-4f28-b192-b19cd9a6c366', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('d7ba7293-e348-49ed-9870-98d53b79dede', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('d8ccf8bd-b110-488b-bcf6-dd1a39d2e691', null, false, null, null, null, null, null, true, false, 'approved', null),
  ('d8f2601b-d01e-4e9e-b8f8-5b6fd1f25ffd', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('daca69b4-37dd-4112-af2f-7e9d5c404042', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('dad519cb-40b9-4f64-b3b4-58ae545c62ac', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('db3f253c-2e4c-4e32-863b-aeac8d77e9c1', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('db6f5c67-6226-47fe-bfd5-73454e731272', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('dbc66f4d-41bc-4239-83cb-2a41b9a23732', 'cd952ebc-efa5-46d2-a078-ec429ca44673', true, 'a602b4f7-c275-4c26-8c12-006d32450e98', 'monthly', null, null, null, false, false, 'approved', null),
  ('dc8206ef-8ab7-4f43-91ba-9f59cd6e0df6', 'cd952ebc-efa5-46d2-a078-ec429ca44673', true, 'a602b4f7-c275-4c26-8c12-006d32450e98', 'monthly', null, null, null, false, false, 'approved', null),
  ('dccd8e19-cd19-4c56-b6e4-bd808e460103', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('dd607b5e-34d4-4073-a15f-9a53a578aab4', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('dd75c2dc-867b-460e-acff-85c33763f705', null, false, null, null, null, null, null, true, false, 'approved', null),
  ('de2e736e-28d7-4d9e-8112-607e6e99d6d6', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('def60240-2960-4f7c-9312-5f086251e81c', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('df970ea1-0ea0-4f44-b52a-f7279cc91a47', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('e02a00bb-2f70-49c2-81cf-799a8938faf8', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('e29b3922-ab20-4f51-804e-5a0b1ba499a8', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('e3858e37-df19-409c-8ee0-cb483cf20091', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('e435c65b-dbf3-4eaa-95a2-87385e9f54c0', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('e4a1a46c-9dc1-4f92-b016-33b8b1804628', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('e4deee92-82bf-453c-b09b-19ea358a7d26', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('e50a6935-8877-42df-bb07-c9fc1b928e97', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('e50d01f2-e497-4b57-8dc7-b25d9ae8ac2d', '513469fe-f30c-4909-8ad6-8c34dbec91ce', true, '12c5d699-a4c7-4ea6-ac30-19697ead7188', 'monthly', null, null, null, false, false, 'approved', null),
  ('e54fa3ed-e6ef-47f8-b42f-cf2b255f36cd', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('e5dc5b78-e13b-4d61-b581-38f1e442bda7', '869e0697-e2c4-4eb7-acb8-743508a242a3', true, '4f20196d-f1f8-4a41-95c8-edca770190a2', 'weekly', null, null, null, false, false, 'approved', null),
  ('e5dfde5b-4996-447e-9d6d-a1fd46e2b327', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('e5f9b542-2b5e-423e-8010-76a218e86d5c', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('e64bd35f-9580-4f8d-aabf-1fadd2202899', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('e66769c9-60ee-4fe3-b6eb-64568a7856e2', 'bb895ec6-23a6-40ae-b360-843b722dea41', true, '4ec69ff4-7100-4d8a-adce-7971017cb6d6', 'monthly', null, null, null, false, false, 'approved', null),
  ('e67ac3cb-7d04-40a2-ba98-736c97254e21', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('e6b71c07-44e8-4f27-8c04-84361e7c706c', 'cd952ebc-efa5-46d2-a078-ec429ca44673', true, 'a602b4f7-c275-4c26-8c12-006d32450e98', 'monthly', null, null, null, false, false, 'approved', null),
  ('e740abd3-bf5f-49b4-bd50-d7f17c73fd7e', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('e77b7fbb-91fd-45c1-b442-68d5165f227b', 'bb895ec6-23a6-40ae-b360-843b722dea41', true, '4ec69ff4-7100-4d8a-adce-7971017cb6d6', 'monthly', null, null, null, false, false, 'approved', null),
  ('e7fdba1a-8f19-4780-b9a1-c2c3176bacf6', 'cd952ebc-efa5-46d2-a078-ec429ca44673', true, 'a602b4f7-c275-4c26-8c12-006d32450e98', 'monthly', null, null, null, false, false, 'approved', null),
  ('e92eed70-4284-4720-a7b0-657040710a27', 'cd952ebc-efa5-46d2-a078-ec429ca44673', true, 'a602b4f7-c275-4c26-8c12-006d32450e98', 'monthly', null, null, null, false, false, 'approved', null),
  ('ea1d58d4-c9d5-4647-b8e2-386741f99084', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('ebddfc5f-644c-4857-bfbd-520f5b479a04', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('ec2c7b75-babc-46f4-a476-e5d798123f03', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('ec40c55b-951a-4545-a116-7c4f3f163b42', 'cd952ebc-efa5-46d2-a078-ec429ca44673', true, 'a602b4f7-c275-4c26-8c12-006d32450e98', 'monthly', null, null, null, false, false, 'approved', null),
  ('ecb998e0-451f-4891-961d-928f67fc0f15', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('ed77caf4-43cd-4691-94d5-58dd8551d842', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('edbf818e-d154-499d-8696-3c7de5b92f94', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('ef24d5fc-bcd4-463c-86f7-d7ff0c42dd85', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('efee35fc-6a09-4515-95ff-489151e8b268', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('f0e6cd20-6e42-4beb-b918-7e983bf60cb0', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('f1489ebc-ed7d-4f5c-9377-0b7b0902b5ae', '513469fe-f30c-4909-8ad6-8c34dbec91ce', true, '12c5d699-a4c7-4ea6-ac30-19697ead7188', 'monthly', null, null, null, false, false, 'approved', null),
  ('f3e0bee5-4b71-4ba1-ae54-26520b96923a', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('f43bbd21-3c88-4659-84aa-2989928ee2a4', '513469fe-f30c-4909-8ad6-8c34dbec91ce', true, '12c5d699-a4c7-4ea6-ac30-19697ead7188', 'monthly', null, null, null, false, false, 'approved', null),
  ('f4b068f8-e43b-4b81-8cf6-ade699909900', '223622b5-e911-4c06-bc26-e1825af8b00c', true, '47fa2bb6-b2d0-4939-a02f-1e0405d017b1', 'weekly', null, null, null, false, false, 'approved', null),
  ('f604b510-65f0-4c87-95d7-ec339297f5c1', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('f6ff40e3-2ff2-4e24-94bf-214a4e8d8e0a', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('f8f5c5cc-450f-487b-a5a6-1c682f9e8906', '513469fe-f30c-4909-8ad6-8c34dbec91ce', true, '12c5d699-a4c7-4ea6-ac30-19697ead7188', 'monthly', null, null, null, false, false, 'approved', null),
  ('fa0ab232-88e1-41c2-b1d2-6668fe8c6857', 'bb895ec6-23a6-40ae-b360-843b722dea41', true, '4ec69ff4-7100-4d8a-adce-7971017cb6d6', 'monthly', null, null, null, false, false, 'approved', null),
  ('fa19d757-effa-4291-bad6-dc81e895b993', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('fa5d7b68-f3d4-43c6-b80a-b91aba965639', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('fa74fa9a-b574-4540-8709-d6b771cc57e5', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('fab8abdb-acbc-42cf-8925-560c68513a15', 'cd952ebc-efa5-46d2-a078-ec429ca44673', true, 'a602b4f7-c275-4c26-8c12-006d32450e98', 'monthly', null, null, null, false, false, 'approved', null),
  ('fb925a1a-053d-4111-9039-2c435469fe25', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('fcee377c-4e60-4226-a0fa-9326a64ce9c3', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('fe1238c4-bd6c-43bb-8821-890b470c6e54', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('fe1320a6-706a-4c54-8847-5fa265ddb8cf', null, false, null, null, null, null, null, false, false, 'denied', null),
  ('ff1aabbd-64b0-41ea-99f9-67eea36a955b', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('ff25ca45-28bd-4a6f-a976-65814b3bb658', null, false, null, null, null, null, null, false, false, 'approved', null),
  ('fff49892-9e2d-47de-9532-fa73527cdc5e', null, false, null, null, null, null, null, false, false, 'approved', null);

-- Cast each value to whatever type the live column has (text or uuid for ids, integer, date, timestamptz).
do $$
declare sets text; n int;
begin
  select string_agg(format('%I = s.%I::%s', c.column_name, c.column_name, format_type(a.atttypid, a.atttypmod)), ', ')
    into sets
    from information_schema.columns c
    join pg_attribute a on a.attrelid = 'public.events'::regclass and a.attname = c.column_name and not a.attisdropped
   where c.table_schema = 'public' and c.table_name = 'events'
     and c.column_name in ('recurring_group_id', 'is_recurring', 'parent_legacy_id', 'recurring_frequency', 'recurring_day_of_week',
                           'recurring_monthly_ordinal', 'recurrence_end_date', 'is_hidden', 'is_discontinued', 'main_page_status',
                           'status_changed_at');
  execute format('update public.events e set %s from _series_backfill s where e.legacy_id::text = s.legacy_id', sets);
  get diagnostics n = row_count;
  raise notice 'series/visibility backfill: % events updated', n;
end $$;

drop table if exists _series_backfill;

-- ===== Part 3: supabase/backfill/verify_series_visibility.sql =====
-- Read-only checks after the series/visibility migration + backfill. Expected on the 370 imported events:
-- with_group 126 | series 259 | not_visible 20 | feed_rows 246 (before any new uploads).
select
  (select count(*) from public.events where nullif(recurring_group_id::text, '') is not null)                    as with_group,
  (select count(distinct coalesce(nullif(recurring_group_id::text, ''), id::text)) from public.events)            as series,
  (select count(*) from public.events where is_hidden or is_discontinued
                                         or coalesce(main_page_status, 'approved') <> 'approved')                as not_visible,
  (select count(*) from public.events_feed)                                                                       as feed_rows,
  (select count(*) from public.events_feed where is_upcoming)                                                     as feed_upcoming,
  (select count(*) from public.events_feed where not is_upcoming)                                                 as feed_past;
