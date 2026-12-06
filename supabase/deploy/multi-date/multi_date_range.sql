-- Multi-date events (branch feat/multi-date-range). Paste the whole file in the Supabase SQL editor. Safe to re-run.
-- Run AFTER the release 2026-12-05 migrations (auth ownership .. flyer dedup engine) and after 20261214000000_memorial_groups.sql.
--
-- Why: a flyer that prints several dates (a funeral program: viewing Sun Dec 6, family hour + service Mon Dec 7) is ONE event that
-- runs from its earliest to its latest date. Until now only one date fit, so the analyser paired one date with another date's time.
--
-- What it adds. Nothing here changes an existing event; every new column is null for single-date events (they behave as before).
--   events.end_date     date   the LAST calendar date, only when the event spans more than one day. null = one date.
--   events.event_dates  jsonb  every printed date / part, earliest first:
--                              [{"date":"2026-12-06","start_time":"16:00","end_time":"19:00","label":"Viewing"}, ...]
--                              Each date keeps its OWN times and the label exactly as printed (null when none printed). null = none.
--   events.event_date / start_time / end_time / starts_at stay the EARLIEST date's own values (never mixed across dates).
--   publish_event: the public Create Event path may send end_date and event_dates (allowlist + size limits).
--   he_editable_columns(): owners / admins may edit both (update_event, edit_event, admin tools all read this list).
--   a validation trigger: event_dates must be a list of at most 20 {date, start_time, end_time, label} objects with real dates, and
--                         end_date may not be before the earliest date.

-- ───────────── 1. columns ─────────────
alter table public.events
  add column if not exists end_date    date,
  add column if not exists event_dates jsonb;
comment on column public.events.end_date is 'Last calendar date of a multi-date event (event_date is the first). null = a single date.';
comment on column public.events.event_dates is 'Every printed date / part, earliest first: [{date, start_time, end_time, label}]. Label is the printed wording. null = none.';

-- ───────────── 2. validation (every write path: publish, update_event, admin tools, service role) ─────────────
create or replace function public.he_event_dates_check() returns trigger language plpgsql set search_path = public, pg_temp as $$
declare item jsonb; n int := 0; d date; first_day date; last_day date;
begin
  if new.event_dates is not null and jsonb_typeof(new.event_dates) <> 'null' then
    if jsonb_typeof(new.event_dates) <> 'array' then raise exception 'event_dates must be a list'; end if;
    if jsonb_array_length(new.event_dates) > 20 then raise exception 'event_dates has too many dates (max 20)'; end if;
    for item in select * from jsonb_array_elements(new.event_dates) loop
      n := n + 1;
      if jsonb_typeof(item) <> 'object' then raise exception 'event_dates item % must be an object', n; end if;
      if coalesce(item->>'date', '') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'event_dates item % needs a date as YYYY-MM-DD', n; end if;
      begin d := (item->>'date')::date; exception when others then raise exception 'event_dates item % has an invalid date', n; end;
      if coalesce(item->>'start_time', '') <> '' and item->>'start_time' !~ '^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$' then raise exception 'event_dates item % has an invalid start_time', n; end if;
      if coalesce(item->>'end_time', '') <> '' and item->>'end_time' !~ '^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$' then raise exception 'event_dates item % has an invalid end_time', n; end if;
      if length(coalesce(item->>'label', '')) > 120 then raise exception 'event_dates item % label is too long', n; end if;
      first_day := least(first_day, d); last_day := greatest(last_day, d);   -- least / greatest skip nulls
    end loop;
  end if;
  if new.end_date is not null then
    begin
      if first_day is null then
        first_day := left(new.event_date::text, 10)::date;   -- event_date is date / timestamp / timestamptz / text depending on the project
      end if;
    exception when others then first_day := null; end;
    if first_day is not null and new.end_date < first_day then raise exception 'end_date cannot be before the first date'; end if;
  end if;
  return new;
end $$;
drop trigger if exists he_event_dates_check on public.events;
create trigger he_event_dates_check before insert or update of event_date, end_date, event_dates on public.events
  for each row execute function public.he_event_dates_check();

-- ───────────── 3. publish_event allowlist (the restricted Create Event path) ─────────────
-- The restricted publish keeps an allowlist of columns and size limits inside publish_event_gated (or publish_event on a project that
-- never got the series wrapper). Patch that one definition in place: end_date as a short text, event_dates as a list of at most 20.
do $patch$
declare fn regprocedure; def text; new_def text;
begin
  fn := coalesce(to_regprocedure('public.publish_event_gated(jsonb,jsonb,jsonb,jsonb)'), to_regprocedure('public.publish_event(jsonb,jsonb,jsonb,jsonb)'));
  if fn is null then return; end if;   -- no publish_event on this schema (eval / smoke): nothing to patch
  def := pg_get_functiondef(fn);
  if def not like '%text_cols constant jsonb%' then
    -- publish_event here is the thin series wrapper; the allowlist lives in publish_event_gated
    return;
  end if;
  if def like '%"event_dates"%' then return; end if;   -- already patched
  new_def := replace(def, '"ends_at":40}', '"ends_at":40,"end_date":40}');
  new_def := replace(new_def, '"genre_tags":4000}', '"genre_tags":4000,"event_dates":20000}');
  new_def := replace(new_def, 'when ''ticket_pricing_tiers'' then 20 else 60 end', 'when ''ticket_pricing_tiers'' then 20 when ''event_dates'' then 20 else 60 end');
  if new_def not like '%"end_date":40%' or new_def not like '%"event_dates":20000%' or new_def not like '%when ''event_dates'' then 20%' then
    raise exception 'multi_date_range: could not patch % (its text changed); ask for a manual patch', fn;
  end if;
  execute new_def;
end $patch$;

-- ───────────── 4. who may edit the new columns ─────────────
do $edit$
declare def text;
begin
  if to_regprocedure('public.he_editable_columns()') is null then return; end if;
  def := pg_get_functiondef('public.he_editable_columns()'::regprocedure);
  if def like '%event_dates%' then return; end if;
  def := replace(def, '''event_date'',', '''event_date'',''end_date'',''event_dates'',');
  if def not like '%event_dates%' then raise exception 'multi_date_range: could not add end_date / event_dates to he_editable_columns()'; end if;
  execute def;
end $edit$;
